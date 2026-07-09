import { HardhatUserConfig } from "hardhat/config";
import "@nomicfoundation/hardhat-toolbox";

// Deployer key for live networks. TESTNET key only for now — NEVER commit a real key (see .env.example).
const PRIVATE_KEY = process.env.PRIVATE_KEY || process.env.DEPLOYER_PRIVATE_KEY;
const accounts = PRIVATE_KEY ? [PRIVATE_KEY] : [];

const config: HardhatUserConfig = {
  solidity: {
    version: "0.8.28",
    settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: "cancun" },
  },
  networks: {
    // local in-process chain is the implicit `hardhat` network (no entry needed)
    baseSepolia: {
      url: process.env.BASE_SEPOLIA_RPC || "https://sepolia.base.org",
      accounts,
      chainId: 84532,
    },
    // mainnet — audit-gated; only usable once a funded PRIVATE_KEY + a security audit are in place
    base: {
      url: process.env.BASE_RPC || "https://mainnet.base.org",
      accounts,
      chainId: 8453,
    },
    // Monad — for MythSettlement (bond⇄MYTH). Mainnet chainId 143.
    monad: {
      url: process.env.MONAD_RPC || "https://monad.rpc.blxrbdn.com",
      accounts,
      chainId: 143,
    },
    monadTestnet: {
      url: process.env.MONAD_TESTNET_RPC || "https://testnet-rpc.monad.xyz",
      accounts,
      chainId: Number(process.env.MONAD_TESTNET_CHAIN_ID || 10143),
    },
  },
};

export default config;
