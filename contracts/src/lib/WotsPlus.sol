// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice A WOTS+ one-time signature plus the Merkle proof of its leaf.
/// @param leafIndex Leaf of the key tree that signed (each leaf signs once).
/// @param chains    The 67 WOTS+ signature values.
/// @param proof     Sibling hashes from the leaf to the root (4 for a 16-leaf tree).
struct WotsSig {
    uint32 leafIndex;
    bytes32[67] chains;
    bytes32[] proof;
}

/// @title WotsPlus
/// @notice Verifies WOTS+ signatures (n = 32, w = 16, len = 67) against a Merkle root of leaf
///         public keys, using keccak256 only. Its security rests on hash preimage resistance,
///         not on the discrete-log problem a quantum computer breaks.
/// @dev Must stay byte-for-byte compatible with packages/hashsig (TypeScript).
///      Chain step j of chain i for leaf k:
///        key     = keccak256(pubSeed ‖ uint32 k ‖ uint8 i ‖ uint8 j ‖ 0x01)
///        bitmask = keccak256(pubSeed ‖ uint32 k ‖ uint8 i ‖ uint8 j ‖ 0x02)
///        x       = keccak256(key ‖ (x ^ bitmask))
///      Leaf node  = keccak256(0x00 ‖ uint32 k ‖ keccak256(pk[0] ‖ … ‖ pk[66]))
///      Inner node = keccak256(0x01 ‖ left ‖ right)
library WotsPlus {
    uint256 internal constant LEN1 = 64;
    uint256 internal constant LEN = 67;
    uint256 internal constant MAX_STEP = 15;
    uint256 internal constant TREE_HEIGHT = 4;

    /// @notice 64 message nibbles (high nibble first) and 3 checksum nibbles.
    function baseW(bytes32 digest) internal pure returns (uint8[67] memory b) {
        uint256 csum;
        for (uint256 i; i < 32; ++i) {
            uint8 byt = uint8(digest[i]);
            uint8 hi = byt >> 4;
            uint8 lo = byt & 0x0f;
            b[2 * i] = hi;
            b[2 * i + 1] = lo;
            csum += 30 - hi - lo;
        }
        b[64] = uint8((csum >> 8) & 0x0f);
        b[65] = uint8((csum >> 4) & 0x0f);
        b[66] = uint8(csum & 0x0f);
    }

    /// @notice Applies `steps` chain steps to `x` starting at position `start` of chain `i`.
    /// @dev Hashes in a scratch area past the free memory pointer, so memory does not grow per step.
    function chain(bytes32 x, uint256 i, uint256 start, uint256 steps, bytes32 pubSeed, uint32 leaf)
        internal
        pure
        returns (bytes32 r)
    {
        assembly ("memory-safe") {
            let buf := mload(0x40)
            mstore(buf, pubSeed)
            mstore(add(buf, 32), shl(224, leaf))
            mstore8(add(buf, 36), i)
            r := x
            let end := add(start, steps)
            for { let j := start } lt(j, end) { j := add(j, 1) } {
                mstore8(add(buf, 37), j)
                mstore8(add(buf, 38), 1)
                let key := keccak256(buf, 39)
                mstore8(add(buf, 38), 2)
                let mask := keccak256(buf, 39)
                mstore(add(buf, 64), key)
                mstore(add(buf, 96), xor(r, mask))
                r := keccak256(add(buf, 64), 64)
            }
        }
    }

    /// @notice Compressed public key of the leaf that produced `q` for `digest`.
    function leafPublicKey(bytes32 digest, WotsSig calldata q, bytes32 pubSeed) internal pure returns (bytes32) {
        uint8[67] memory b = baseW(digest);
        bytes32[67] memory pk;
        for (uint256 i; i < LEN; ++i) {
            pk[i] = chain(q.chains[i], i, b[i], MAX_STEP - b[i], pubSeed, q.leafIndex);
        }
        return keccak256(abi.encodePacked(pk));
    }

    /// @notice True if `q` is a valid WOTS+ signature of `digest` by a leaf under `root`.
    function verify(bytes32 digest, WotsSig calldata q, bytes32 pubSeed, bytes32 root) internal pure returns (bool) {
        if (q.proof.length != TREE_HEIGHT) return false;
        bytes32 h = keccak256(abi.encodePacked(bytes1(0x00), q.leafIndex, leafPublicKey(digest, q, pubSeed)));
        uint256 idx = q.leafIndex;
        for (uint256 l; l < TREE_HEIGHT; ++l) {
            bytes32 s = q.proof[l];
            h = idx & 1 == 0
                ? keccak256(abi.encodePacked(bytes1(0x01), h, s))
                : keccak256(abi.encodePacked(bytes1(0x01), s, h));
            idx >>= 1;
        }
        return h == root;
    }
}
