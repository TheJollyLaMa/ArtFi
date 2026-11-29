// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import "@openzeppelin/contracts/token/ERC1155/ERC1155.sol";
import "@openzeppelin/contracts/token/ERC721/ERC721.sol";

contract MockSupporter1155 is ERC1155 {
    constructor() ERC1155("ipfs://supporter/{id}") {}

    function mint(address to, uint256 id, uint256 amount) external {
        _mint(to, id, amount, "");
    }
}

contract MockReward721 is ERC721 {
    constructor() ERC721("Reward", "RWD") {}

    function mint(address to, uint256 tokenId) external {
        _mint(to, tokenId);
    }
}
