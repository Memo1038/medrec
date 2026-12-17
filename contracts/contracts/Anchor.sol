// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// Stores one Merkle root per UTC day (day = YYYYMMDD). A root can be written once and never changed.
contract Anchor {
    address public immutable owner;
    mapping(uint32 => bytes32) public roots;

    event Anchored(uint32 indexed day, bytes32 root);

    error NotOwner();
    error AlreadyAnchored(uint32 day);
    error EmptyRoot();

    constructor() {
        owner = msg.sender;
    }

    function anchor(uint32 day, bytes32 root) external {
        if (msg.sender != owner) revert NotOwner();
        if (root == bytes32(0)) revert EmptyRoot();
        if (roots[day] != bytes32(0)) revert AlreadyAnchored(day);
        roots[day] = root;
        emit Anchored(day, root);
    }
}
