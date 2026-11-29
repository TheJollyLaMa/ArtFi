// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import "@openzeppelin/contracts/access/AccessControl.sol";
import "@openzeppelin/contracts/token/ERC1155/IERC1155.sol";
import "@openzeppelin/contracts/token/ERC1155/IERC1155Receiver.sol";
import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import "@openzeppelin/contracts/token/ERC721/IERC721Receiver.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "@openzeppelin/contracts/utils/introspection/ERC165Checker.sol";

/// @notice Shared escrow for NFT rewards (campaigns, promotions, live performances).
/// Each escrow ID (for example keccak256("decentbusking:campaign:<id>")) holds its own
/// ERC-1155 / ERC-721 lots until a releaser delivers them to winners or the depositor
/// reclaims the remainder after the claim deadline.
/// Deposit by calling the token's safeTransferFrom to this contract with
/// data = abi.encode(bytes32 escrowId, uint64 claimDeadline).
contract RewardNftEscrow is AccessControl, ReentrancyGuard, IERC1155Receiver, IERC721Receiver {
    using SafeERC20 for IERC20;

    bytes32 public constant DEPOSITOR_ROLE = keccak256("DEPOSITOR_ROLE");
    bytes32 public constant RELEASER_ROLE = keccak256("RELEASER_ROLE");
    uint8 public constant KIND_ERC1155 = 1;
    uint8 public constant KIND_ERC721 = 2;

    struct Escrow {
        address depositor;
        uint64 claimDeadline;
    }

    mapping(bytes32 => Escrow) public escrows;
    mapping(bytes32 => mapping(address => mapping(uint256 => uint256))) public held;
    mapping(address => uint8) public tokenKind;
    mapping(bytes32 => bool) public usedWorkRefs;
    bool public recoveryDisabled;

    event Deposited(bytes32 indexed escrowId, address indexed token, uint256 indexed tokenId, address depositor, uint256 amount, uint64 claimDeadline);
    event ClaimDeadlineExtended(bytes32 indexed escrowId, uint64 claimDeadline);
    event Released(bytes32 indexed escrowId, address indexed token, uint256 indexed tokenId, address recipient, uint256 amount, bytes32 workRef);
    event Reclaimed(bytes32 indexed escrowId, address indexed token, uint256 indexed tokenId, address depositor, uint256 amount);
    event PrototypeRecovery(address indexed administrator, address indexed asset, uint256 indexed tokenId, address recipient, uint256 amount);
    event RecoveryDisabled();
    event TokenKindSet(address indexed token, uint8 kind);

    error InvalidConfiguration();
    error InvalidDeposit();
    error InvalidRelease();
    error WorkReferenceUsed();
    error InsufficientEscrow();
    error ClaimWindowOpen();
    error Unauthorized();
    error InvalidRecovery();
    error RecoveryUnavailable();

    constructor(address defaultAdmin, address depositor, address releaser, address[] memory erc1155Tokens) {
        if (defaultAdmin == address(0) || depositor == address(0) || releaser == address(0)) revert InvalidConfiguration();
        _grantRole(DEFAULT_ADMIN_ROLE, defaultAdmin);
        _grantRole(DEPOSITOR_ROLE, depositor);
        _grantRole(RELEASER_ROLE, releaser);
        for (uint256 i; i < erc1155Tokens.length; i++) {
            _setTokenKind(erc1155Tokens[i], KIND_ERC1155);
        }
    }

    /// @notice Allowlists an NFT collection (kind 1 = ERC-1155, 2 = ERC-721) or removes it (kind 0).
    /// Only allowlisted collections can deposit, so arbitrary contracts cannot fake receiver hooks.
    /// Removing a collection blocks new deposits only; held lots must still be released or reclaimed,
    /// so re-allowlist it with the same kind before doing that.
    function setTokenKind(address token, uint8 kind) external onlyRole(DEFAULT_ADMIN_ROLE) {
        _setTokenKind(token, kind);
    }

    function onERC1155Received(address, address from, uint256 id, uint256 value, bytes calldata data)
        external
        override
        returns (bytes4)
    {
        _deposit(KIND_ERC1155, from, id, value, data);
        return this.onERC1155Received.selector;
    }

    function onERC1155BatchReceived(
        address,
        address from,
        uint256[] calldata ids,
        uint256[] calldata values,
        bytes calldata data
    ) external override returns (bytes4) {
        if (ids.length == 0 || ids.length != values.length) revert InvalidDeposit();
        for (uint256 i; i < ids.length; i++) {
            _deposit(KIND_ERC1155, from, ids[i], values[i], data);
        }
        return this.onERC1155BatchReceived.selector;
    }

    function onERC721Received(address, address from, uint256 tokenId, bytes calldata data)
        external
        override
        returns (bytes4)
    {
        _deposit(KIND_ERC721, from, tokenId, 1, data);
        return this.onERC721Received.selector;
    }

    function extendClaimDeadline(bytes32 escrowId, uint64 claimDeadline) external {
        Escrow storage escrow = escrows[escrowId];
        if (escrow.depositor == address(0)) revert InvalidDeposit();
        if (msg.sender != escrow.depositor && !hasRole(DEFAULT_ADMIN_ROLE, msg.sender)) revert Unauthorized();
        if (claimDeadline <= escrow.claimDeadline) revert InvalidDeposit();
        escrow.claimDeadline = claimDeadline;
        emit ClaimDeadlineExtended(escrowId, claimDeadline);
    }

    function release(
        bytes32 escrowId,
        address token,
        uint256 tokenId,
        address recipient,
        uint256 amount,
        bytes32 workRef
    ) external onlyRole(RELEASER_ROLE) nonReentrant {
        if (recipient == address(0) || recipient == address(this) || amount == 0 || workRef == bytes32(0)) {
            revert InvalidRelease();
        }
        if (usedWorkRefs[workRef]) revert WorkReferenceUsed();
        if (held[escrowId][token][tokenId] < amount) revert InsufficientEscrow();
        usedWorkRefs[workRef] = true;
        held[escrowId][token][tokenId] -= amount;
        _send(token, tokenId, recipient, amount);
        emit Released(escrowId, token, tokenId, recipient, amount, workRef);
    }

    /// @notice Returns undistributed NFTs to the depositor once the claim window has closed.
    function reclaim(bytes32 escrowId, address token, uint256 tokenId, uint256 amount) external nonReentrant {
        Escrow memory escrow = escrows[escrowId];
        if (msg.sender != escrow.depositor && !hasRole(DEFAULT_ADMIN_ROLE, msg.sender)) revert Unauthorized();
        if (block.timestamp < escrow.claimDeadline) revert ClaimWindowOpen();
        if (amount == 0 || held[escrowId][token][tokenId] < amount) revert InsufficientEscrow();
        held[escrowId][token][tokenId] -= amount;
        _send(token, tokenId, escrow.depositor, amount);
        emit Reclaimed(escrowId, token, tokenId, escrow.depositor, amount);
    }

    /// @notice Prototype backdoor: moves any asset held here (bypassing escrow accounting).
    /// asset == address(0) recovers native ETH. Disable permanently with disablePrototypeRecovery.
    function recoverPrototype(address asset, uint256 tokenId, uint256 amount, address recipient)
        external
        onlyRole(DEFAULT_ADMIN_ROLE)
        nonReentrant
    {
        if (recoveryDisabled || recipient == address(0) || recipient == address(this) || amount == 0) {
            revert InvalidRecovery();
        }
        if (asset == address(0)) {
            (bool sent,) = payable(recipient).call{value: amount}("");
            if (!sent) revert InvalidRecovery();
        } else if (ERC165Checker.supportsInterface(asset, type(IERC1155).interfaceId)) {
            IERC1155(asset).safeTransferFrom(address(this), recipient, tokenId, amount, "");
        } else if (ERC165Checker.supportsInterface(asset, type(IERC721).interfaceId)) {
            if (amount != 1) revert InvalidRecovery();
            IERC721(asset).transferFrom(address(this), recipient, tokenId);
        } else {
            IERC20(asset).safeTransfer(recipient, amount);
        }
        emit PrototypeRecovery(msg.sender, asset, tokenId, recipient, amount);
    }

    function disablePrototypeRecovery() external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (recoveryDisabled) revert RecoveryUnavailable();
        recoveryDisabled = true;
        emit RecoveryDisabled();
    }

    function supportsInterface(bytes4 interfaceId) public view override(AccessControl, IERC165) returns (bool) {
        return interfaceId == type(IERC1155Receiver).interfaceId ||
            interfaceId == type(IERC721Receiver).interfaceId ||
            super.supportsInterface(interfaceId);
    }

    function _deposit(uint8 kind, address from, uint256 tokenId, uint256 amount, bytes calldata data) private {
        if (data.length != 64 || amount == 0 || !hasRole(DEPOSITOR_ROLE, from)) revert InvalidDeposit();
        (bytes32 escrowId, uint64 claimDeadline) = abi.decode(data, (bytes32, uint64));
        if (escrowId == bytes32(0) || claimDeadline <= block.timestamp) revert InvalidDeposit();

        if (tokenKind[msg.sender] != kind) revert InvalidDeposit();

        Escrow storage escrow = escrows[escrowId];
        if (escrow.depositor == address(0)) {
            escrow.depositor = from;
            escrow.claimDeadline = claimDeadline;
        } else {
            if (escrow.depositor != from) revert Unauthorized();
            if (claimDeadline > escrow.claimDeadline) {
                escrow.claimDeadline = claimDeadline;
                emit ClaimDeadlineExtended(escrowId, claimDeadline);
            }
        }
        held[escrowId][msg.sender][tokenId] += amount;
        emit Deposited(escrowId, msg.sender, tokenId, from, amount, escrow.claimDeadline);
    }

    function _setTokenKind(address token, uint8 kind) private {
        if (token.code.length == 0 || kind > KIND_ERC721) revert InvalidConfiguration();
        tokenKind[token] = kind;
        emit TokenKindSet(token, kind);
    }

    function _send(address token, uint256 tokenId, address recipient, uint256 amount) private {
        uint8 kind = tokenKind[token];
        if (kind == KIND_ERC721) {
            IERC721(token).safeTransferFrom(address(this), recipient, tokenId);
        } else if (kind == KIND_ERC1155) {
            IERC1155(token).safeTransferFrom(address(this), recipient, tokenId, amount, "");
        } else {
            revert InvalidConfiguration();
        }
    }
}
