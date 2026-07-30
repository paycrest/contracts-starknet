# Gateway class upgrade — settle_in rebate

Adds `rebate_percent` to Starknet `settle_in` (mirrors EVM Gateway settleIn rebate).

## Proxy (unchanged)

| Network | Gateway proxy |
|---------|---------------|
| SN_MAIN | `0x06ff3a3b1532da65594fc98f9ca7200af6c3dbaf37e7339b0ebd3b3f2390c583` |

## Upgrade results (2026-07-30)

| Field | Value |
|-------|-------|
| Deployer | `0x032d13ffa6cbd17949ef27f6387cb99ba607d3767e6b8cd455e73139417dd770` |
| New class hash | `0x1d6fbdbc7c5b6be7ac8fc958f6ebfb83b11a00a6c958b09c948c4361070c51d` |
| Declare tx | [`0x473f224578ed5144aeb27d19534def5cdcada41076b40e4ff36be6d1b51a522`](https://starkscan.co/tx/0x473f224578ed5144aeb27d19534def5cdcada41076b40e4ff36be6d1b51a522) |
| Upgrade tx | [`0x64a3d204809697a2b76b1b7d2b99bd99827603b6c8febfab67d328724a3df28`](https://starkscan.co/tx/0x64a3d204809697a2b76b1b7d2b99bd99827603b6c8febfab67d328724a3df28) |
| Voyager verify | Attempted via `sncast verify`; failed with `Error: EOF` (on-chain upgrade succeeded) |

## Aggregator

Aggregator #976 already packs/indexes Starknet `rebate_percent` for settle_in.
