// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import "@openzeppelin/contracts/token/ERC20/ERC20.sol";

contract MockOmmmRewardPool is ERC20 {
    address public immutable admin;
    mapping(address => uint256) public remainingBudget;
    mapping(bytes32 => bool) public usedEvidence;

    constructor(address defaultAdmin) ERC20("Mock Ommm", "mOMMM") {
        require(defaultAdmin != address(0), "Admin is required");
        admin = defaultAdmin;
    }

    function setBudget(address minter, uint256 units) external {
        require(msg.sender == admin, "Only admin");
        remainingBudget[minter] = units;
    }

    function reward(address recipient, uint256 units, bytes32 evidence) external {
        require(recipient != address(0) && units != 0 && evidence != bytes32(0), "Invalid reward");
        require(!usedEvidence[evidence], "Evidence already used");
        require(remainingBudget[msg.sender] >= units, "Insufficient budget");
        usedEvidence[evidence] = true;
        remainingBudget[msg.sender] -= units;
        _mint(recipient, units);
    }
}
