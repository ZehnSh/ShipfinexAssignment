import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

export default buildModule("ShipFinexModule", (m) => {
  // 1. Deploy MockUSDT
  const usdt = m.contract("MockUSDT");

  // 2. Deploy MATToken (operator = deployer)
  const matToken = m.contract("MATToken", ["Vessel Alpha MAT", "VAMT"]);

  // 3. Deploy YieldDistributor with USDT address
  const yieldDistributor = m.contract("YieldDistributor", [usdt]);

  // 4. Deploy SecondaryMarket with USDT address
  const secondaryMarket = m.contract("SecondaryMarket", [usdt]);

  // 5. Approve the market contract on MATToken so it can receive escrow
  m.call(matToken, "approveAddress", [secondaryMarket], {
    id: "approve_market",
  });

  return { usdt, matToken, yieldDistributor, secondaryMarket };
});
