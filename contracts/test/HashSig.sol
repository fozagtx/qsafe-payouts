// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {WotsPlus, WotsSig} from "../src/lib/WotsPlus.sol";

/// @dev Solidity mirror of the TypeScript signer in packages/hashsig, for tests only.
///      Never sign real payouts on-chain: the master seed would be public.
library HashSig {
    uint256 internal constant LEAVES = 16;

    function secretKey(bytes32 masterSeed, uint32 leaf, uint8 i) internal pure returns (bytes32) {
        return keccak256(abi.encodePacked(masterSeed, leaf, i));
    }

    function compressedPk(bytes32 masterSeed, bytes32 pubSeed, uint32 leaf) internal pure returns (bytes32) {
        bytes32[67] memory pk;
        for (uint256 i; i < 67; ++i) {
            pk[i] = WotsPlus.chain(secretKey(masterSeed, leaf, uint8(i)), i, 0, 15, pubSeed, leaf);
        }
        return keccak256(abi.encodePacked(pk));
    }

    function leafNode(uint32 leaf, bytes32 L) internal pure returns (bytes32) {
        return keccak256(abi.encodePacked(bytes1(0x00), leaf, L));
    }

    function inner(bytes32 l, bytes32 r) internal pure returns (bytes32) {
        return keccak256(abi.encodePacked(bytes1(0x01), l, r));
    }

    /// @return nodes The 16 leaf nodes. @return root The Merkle root.
    function buildTree(bytes32 masterSeed, bytes32 pubSeed)
        internal
        pure
        returns (bytes32[16] memory nodes, bytes32 root)
    {
        for (uint32 k; k < LEAVES; ++k) {
            nodes[k] = leafNode(k, compressedPk(masterSeed, pubSeed, k));
        }
        root = rootOf(nodes);
    }

    function rootOf(bytes32[16] memory nodes) internal pure returns (bytes32) {
        bytes32[16] memory lvl;
        for (uint256 i; i < LEAVES; ++i) lvl[i] = nodes[i];
        for (uint256 n = LEAVES; n > 1; n /= 2) {
            for (uint256 i; i < n / 2; ++i) {
                lvl[i] = inner(lvl[2 * i], lvl[2 * i + 1]);
            }
        }
        return lvl[0];
    }

    function proof(bytes32[16] memory nodes, uint32 leaf) internal pure returns (bytes32[] memory out) {
        out = new bytes32[](4);
        bytes32[16] memory lvl;
        for (uint256 i; i < LEAVES; ++i) lvl[i] = nodes[i];
        uint256 idx = leaf;
        uint256 n = LEAVES;
        for (uint256 l; l < 4; ++l) {
            out[l] = lvl[idx ^ 1];
            for (uint256 i; i < n / 2; ++i) {
                lvl[i] = inner(lvl[2 * i], lvl[2 * i + 1]);
            }
            idx >>= 1;
            n /= 2;
        }
    }

    function sign(bytes32 digest, bytes32 masterSeed, bytes32 pubSeed, uint32 leaf, bytes32[16] memory nodes)
        internal
        pure
        returns (WotsSig memory q)
    {
        uint8[67] memory b = WotsPlus.baseW(digest);
        q.leafIndex = leaf;
        for (uint256 i; i < 67; ++i) {
            q.chains[i] = WotsPlus.chain(secretKey(masterSeed, leaf, uint8(i)), i, 0, b[i], pubSeed, leaf);
        }
        q.proof = proof(nodes, leaf);
    }
}
