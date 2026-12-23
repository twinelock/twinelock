# Third-party code

| Where | What | Licence |
|---|---|---|
| `contracts/src/vendor/zknox`, `lib/pq` | ML-DSA verifier and key expansion from [ETHDILITHIUM](https://github.com/ZKNoxHQ/ETHDILITHIUM), commit `742604e`. `lib/pq/mldsa87.js` was changed to drop its ethers dependency. | MIT |
| `contracts/lib/InterfaceVerifier` | [InterfaceVerifier](https://github.com/ZKNOXHQ/InterfaceVerifier), commit `5ec0596` | MIT |
| `contracts/lib/openzeppelin-contracts` | OpenZeppelin Contracts 5.4.0 (git submodule) | MIT |
| `contracts/lib/forge-std` | Forge Standard Library 1.18.0 (git submodule, tests only) | MIT or Apache-2.0 |

npm dependencies are listed in `package.json` and keep their own licences.

Each folder of ZKNoX code keeps its own `LICENSE` file.
