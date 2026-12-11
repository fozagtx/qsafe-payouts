import type { Hex } from "viem";

/** Fixed seeds for test vectors. Never use these for real funds. */
export const FIXED = {
  masterSeed: "0x1111111111111111111111111111111111111111111111111111111111111111" as Hex,
  pubSeed: "0x2222222222222222222222222222222222222222222222222222222222222222" as Hex,
  expectedRoot: "0xf1d6ef3c1057565704751b2c5cccb3e542163c6d5c62cfca94e1a5bb5a84bf28" as Hex,
};
