import { COMPANY_WALLET } from "@orrery/shared";

export const API_URL = process.env.NEXT_PUBLIC_API_URL || "";
export const HL_BUILDER_ADDRESS = (process.env.NEXT_PUBLIC_HL_BUILDER_ADDRESS || COMPANY_WALLET).toLowerCase() as `0x${string}`;
export const HL_BUILDER_FEE_BPS = Number(process.env.NEXT_PUBLIC_HL_BUILDER_FEE_BPS || "1.5");
