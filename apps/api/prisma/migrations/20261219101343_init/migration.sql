-- CreateEnum
CREATE TYPE "FeeSource" AS ENUM ('PERPS_BUILDER', 'SWAP', 'CREDIT', 'FIXED_CREDIT', 'OTC');

-- CreateEnum
CREATE TYPE "OtcStatus" AS ENUM ('OPEN', 'FILLED', 'CANCELLED', 'EXPIRED');

-- CreateTable
CREATE TABLE "IndexerCursor" (
    "id" TEXT NOT NULL,
    "chainId" INTEGER NOT NULL,
    "contractAddress" TEXT NOT NULL,
    "lastBlock" BIGINT NOT NULL,
    "lastBlockHash" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "IndexerCursor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProtocolEvent" (
    "id" TEXT NOT NULL,
    "chainId" INTEGER NOT NULL,
    "txHash" TEXT NOT NULL,
    "logIndex" INTEGER NOT NULL,
    "blockNumber" BIGINT NOT NULL,
    "blockTime" TIMESTAMP(3) NOT NULL,
    "contract" TEXT NOT NULL,
    "eventName" TEXT NOT NULL,
    "payloadJson" JSONB NOT NULL,

    CONSTRAINT "ProtocolEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OtcDeal" (
    "dealId" DECIMAL(78,0) NOT NULL,
    "maker" TEXT NOT NULL,
    "allowedTaker" TEXT,
    "sellToken" TEXT NOT NULL,
    "buyToken" TEXT NOT NULL,
    "totalSellRaw" DECIMAL(78,0) NOT NULL,
    "remainingSellRaw" DECIMAL(78,0) NOT NULL,
    "minFillRaw" DECIMAL(78,0) NOT NULL,
    "totalBuyRaw" DECIMAL(78,0) NOT NULL,
    "cliffSeconds" INTEGER NOT NULL,
    "vestingSeconds" INTEGER NOT NULL,
    "expiry" TIMESTAMP(3) NOT NULL,
    "status" "OtcStatus" NOT NULL DEFAULT 'OPEN',
    "createdTxHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OtcDeal_pkey" PRIMARY KEY ("dealId")
);

-- CreateTable
CREATE TABLE "OtcVestingPosition" (
    "vestingId" DECIMAL(78,0) NOT NULL,
    "dealId" DECIMAL(78,0) NOT NULL,
    "taker" TEXT NOT NULL,
    "sellToken" TEXT NOT NULL,
    "totalRaw" DECIMAL(78,0) NOT NULL,
    "claimedRaw" DECIMAL(78,0) NOT NULL,
    "startTime" TIMESTAMP(3) NOT NULL,
    "cliffEnd" TIMESTAMP(3) NOT NULL,
    "endTime" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OtcVestingPosition_pkey" PRIMARY KEY ("vestingId")
);

-- CreateTable
CREATE TABLE "RevenueEvent" (
    "id" TEXT NOT NULL,
    "txHash" TEXT NOT NULL,
    "logIndex" INTEGER NOT NULL,
    "blockTime" TIMESTAMP(3) NOT NULL,
    "source" "FeeSource" NOT NULL,
    "token" TEXT NOT NULL,
    "amountRaw" DECIMAL(78,0) NOT NULL,
    "usdgEquivRaw" DECIMAL(78,0) NOT NULL,

    CONSTRAINT "RevenueEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BurnExecution" (
    "id" TEXT NOT NULL,
    "txHash" TEXT NOT NULL,
    "blockTime" TIMESTAMP(3) NOT NULL,
    "caller" TEXT NOT NULL,
    "usdgSpentRaw" DECIMAL(78,0) NOT NULL,
    "orryBurnedRaw" DECIMAL(78,0) NOT NULL,
    "bountyUsdgRaw" DECIMAL(78,0) NOT NULL,
    "totalOrryBurnedRaw" DECIMAL(78,0) NOT NULL,

    CONSTRAINT "BurnExecution_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReferralCode" (
    "code" TEXT NOT NULL,
    "ownerAddress" TEXT NOT NULL,
    "tier" INTEGER NOT NULL DEFAULT 1,
    "totalReferredVolUsdg" DECIMAL(78,0) NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReferralCode_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "ReferralBinding" (
    "userAddress" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "signature" TEXT NOT NULL,
    "boundAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReferralBinding_pkey" PRIMARY KEY ("userAddress")
);

-- CreateTable
CREATE TABLE "PointsEpoch" (
    "epochId" INTEGER NOT NULL,
    "startTime" TIMESTAMP(3) NOT NULL,
    "endTime" TIMESTAMP(3) NOT NULL,
    "merkleRoot" TEXT,
    "totalOrryAllocated" DECIMAL(78,0) NOT NULL,
    "publishedAt" TIMESTAMP(3),

    CONSTRAINT "PointsEpoch_pkey" PRIMARY KEY ("epochId")
);

-- CreateTable
CREATE TABLE "UserEpochPoints" (
    "epochId" INTEGER NOT NULL,
    "userAddress" TEXT NOT NULL,
    "perpsPts" DECIMAL(36,6) NOT NULL DEFAULT 0,
    "swapPts" DECIMAL(36,6) NOT NULL DEFAULT 0,
    "creditPts" DECIMAL(36,6) NOT NULL DEFAULT 0,
    "otcPts" DECIMAL(36,6) NOT NULL DEFAULT 0,
    "referralPts" DECIMAL(36,6) NOT NULL DEFAULT 0,
    "totalPts" DECIMAL(36,6) NOT NULL DEFAULT 0,
    "orryRewardRaw" DECIMAL(78,0) NOT NULL DEFAULT 0,
    "merkleProofJson" JSONB,

    CONSTRAINT "UserEpochPoints_pkey" PRIMARY KEY ("epochId","userAddress")
);

-- CreateTable
CREATE TABLE "LeaderboardEntry" (
    "timeframe" TEXT NOT NULL,
    "userAddress" TEXT NOT NULL,
    "volumeUsd" DECIMAL(36,6) NOT NULL,
    "realizedPnlUsd" DECIMAL(36,6) NOT NULL,
    "roiPct" DECIMAL(18,6) NOT NULL,
    "points" DECIMAL(36,6) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LeaderboardEntry_pkey" PRIMARY KEY ("timeframe","userAddress")
);

-- CreateIndex
CREATE UNIQUE INDEX "IndexerCursor_chainId_contractAddress_key" ON "IndexerCursor"("chainId", "contractAddress");

-- CreateIndex
CREATE INDEX "ProtocolEvent_contract_eventName_blockNumber_idx" ON "ProtocolEvent"("contract", "eventName", "blockNumber");

-- CreateIndex
CREATE UNIQUE INDEX "ProtocolEvent_chainId_txHash_logIndex_key" ON "ProtocolEvent"("chainId", "txHash", "logIndex");

-- CreateIndex
CREATE INDEX "OtcDeal_status_sellToken_buyToken_idx" ON "OtcDeal"("status", "sellToken", "buyToken");

-- CreateIndex
CREATE INDEX "OtcDeal_maker_idx" ON "OtcDeal"("maker");

-- CreateIndex
CREATE INDEX "OtcVestingPosition_taker_idx" ON "OtcVestingPosition"("taker");

-- CreateIndex
CREATE INDEX "RevenueEvent_source_blockTime_idx" ON "RevenueEvent"("source", "blockTime");

-- CreateIndex
CREATE UNIQUE INDEX "RevenueEvent_txHash_logIndex_key" ON "RevenueEvent"("txHash", "logIndex");

-- CreateIndex
CREATE UNIQUE INDEX "BurnExecution_txHash_key" ON "BurnExecution"("txHash");

-- CreateIndex
CREATE INDEX "BurnExecution_blockTime_idx" ON "BurnExecution"("blockTime");

-- CreateIndex
CREATE UNIQUE INDEX "ReferralCode_ownerAddress_key" ON "ReferralCode"("ownerAddress");

-- CreateIndex
CREATE INDEX "UserEpochPoints_userAddress_idx" ON "UserEpochPoints"("userAddress");

-- CreateIndex
CREATE INDEX "LeaderboardEntry_timeframe_realizedPnlUsd_idx" ON "LeaderboardEntry"("timeframe", "realizedPnlUsd");

-- CreateIndex
CREATE INDEX "LeaderboardEntry_timeframe_volumeUsd_idx" ON "LeaderboardEntry"("timeframe", "volumeUsd");

-- AddForeignKey
ALTER TABLE "OtcVestingPosition" ADD CONSTRAINT "OtcVestingPosition_dealId_fkey" FOREIGN KEY ("dealId") REFERENCES "OtcDeal"("dealId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReferralBinding" ADD CONSTRAINT "ReferralBinding_code_fkey" FOREIGN KEY ("code") REFERENCES "ReferralCode"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserEpochPoints" ADD CONSTRAINT "UserEpochPoints_epochId_fkey" FOREIGN KEY ("epochId") REFERENCES "PointsEpoch"("epochId") ON DELETE RESTRICT ON UPDATE CASCADE;
