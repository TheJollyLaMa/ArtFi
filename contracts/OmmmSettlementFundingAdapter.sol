// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import "@openzeppelin/contracts/access/AccessControl.sol";
import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

interface IOmmmRewards {
    function reward(address recipient, uint256 units, bytes32 evidence) external;
}

interface ISettlementRouter {
    function funds(bytes32 fundId) external view returns (string memory metadataUri, bool active, bool exists);
    function fundToken(bytes32 fundId, address asset, uint256 amount) external;
}

/// @notice Mints from this adapter's Ommm pool and atomically credits an approved settlement fund.
contract OmmmSettlementFundingAdapter is AccessControl, ReentrancyGuard {
    using SafeERC20 for IERC20;

    bytes32 public constant FUNDING_ROLE = keccak256("FUNDING_ROLE");

    IOmmmRewards public immutable ommm;
    IERC20 public immutable ommmToken;
    ISettlementRouter public immutable router;
    mapping(bytes32 => bool) public allowedFunds;
    bool public recoveryDisabled;

    event FundDestinationUpdated(bytes32 indexed fundId, bool allowed);
    event OmmmFunded(bytes32 indexed fundId, address indexed funder, uint256 units, bytes32 indexed evidence);
    event PrototypeRecovery(address indexed administrator, address indexed asset, address indexed recipient, uint256 amount);
    event RecoveryDisabled();

    error InvalidConfiguration();
    error InvalidFundingRequest();
    error UnauthorizedDestination();
    error UnexpectedRewardAmount();
    error InvalidRecovery();
    error RecoveryUnavailable();

    constructor(
        address defaultAdmin,
        address fundingOperator,
        address ommmAddress,
        address settlementRouter,
        bytes32[] memory initialFundIds
    ) {
        if (
            defaultAdmin == address(0) ||
            fundingOperator == address(0) ||
            ommmAddress.code.length == 0 ||
            settlementRouter.code.length == 0 ||
            initialFundIds.length == 0
        ) revert InvalidConfiguration();

        ommm = IOmmmRewards(ommmAddress);
        ommmToken = IERC20(ommmAddress);
        router = ISettlementRouter(settlementRouter);
        _grantRole(DEFAULT_ADMIN_ROLE, defaultAdmin);
        _grantRole(FUNDING_ROLE, fundingOperator);

        for (uint256 i; i < initialFundIds.length; i++) {
            _setFundAllowed(initialFundIds[i], true);
        }
    }

    function setFundAllowed(bytes32 fundId, bool allowed) external onlyRole(DEFAULT_ADMIN_ROLE) {
        _setFundAllowed(fundId, allowed);
    }

    function fundOmmm(bytes32 fundId, uint256 units, bytes32 evidence)
        external
        onlyRole(FUNDING_ROLE)
        nonReentrant
    {
        if (!allowedFunds[fundId]) revert UnauthorizedDestination();
        if (units == 0 || evidence == bytes32(0)) revert InvalidFundingRequest();

        uint256 balanceBefore = ommmToken.balanceOf(address(this));
        ommm.reward(address(this), units, evidence);
        uint256 balanceAfterMint = ommmToken.balanceOf(address(this));
        if (balanceAfterMint < balanceBefore || balanceAfterMint - balanceBefore != units) {
            revert UnexpectedRewardAmount();
        }

        ommmToken.forceApprove(address(router), units);
        router.fundToken(fundId, address(ommmToken), units);
        ommmToken.forceApprove(address(router), 0);

        if (ommmToken.balanceOf(address(this)) != balanceBefore) revert UnexpectedRewardAmount();
        emit OmmmFunded(fundId, msg.sender, units, evidence);
    }

    function recoverPrototype(address recoveryAsset, address recipient)
        external
        onlyRole(DEFAULT_ADMIN_ROLE)
        nonReentrant
    {
        if (recoveryDisabled || recipient == address(0) || recipient == address(this)) {
            revert InvalidRecovery();
        }

        uint256 amount;
        if (recoveryAsset == address(0)) {
            amount = address(this).balance;
            if (amount == 0) revert InvalidRecovery();
            (bool sent,) = payable(recipient).call{value: amount}("");
            if (!sent) revert InvalidRecovery();
        } else {
            amount = IERC20(recoveryAsset).balanceOf(address(this));
            if (amount == 0) revert InvalidRecovery();
            IERC20(recoveryAsset).safeTransfer(recipient, amount);
        }

        emit PrototypeRecovery(msg.sender, recoveryAsset, recipient, amount);
    }

    function disablePrototypeRecovery() external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (recoveryDisabled) revert RecoveryUnavailable();
        recoveryDisabled = true;
        emit RecoveryDisabled();
    }

    function _setFundAllowed(bytes32 fundId, bool allowed) private {
        if (fundId == bytes32(0)) revert UnauthorizedDestination();
        if (allowed) {
            (, bool active, bool exists) = router.funds(fundId);
            if (!active || !exists) revert UnauthorizedDestination();
        }
        allowedFunds[fundId] = allowed;
        emit FundDestinationUpdated(fundId, allowed);
    }
}
