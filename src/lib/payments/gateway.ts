import type { PaymentMethod, PaymentStatus } from "@/types/database";

/**
 * Payment Provider Integration Interface (Easypaisa / JazzCash)
 *
 * IMPORTANT: No unapproved or simulated payment API calls are made here.
 * Until official merchant credentials and provider API access are provisioned
 * in server environment variables, ALL digital payments MUST go through the
 * manual verification workflow by an authorized Manager or Admin.
 */
export interface PaymentVerificationRequest {
  provider: Extract<PaymentMethod, "easypaisa" | "jazzcash" | "bank_transfer">;
  transactionReference: string;
  expectedAmountPKR: number;
  senderPhone?: string;
}

export interface PaymentVerificationResponse {
  mode: "manual_required" | "official_api";
  provider: PaymentVerificationRequest["provider"];
  verified: boolean;
  recommendedStatus: PaymentStatus;
  message: string;
  checkedAt: string;
}

export interface OfficialPaymentGatewayAdapter {
  readonly providerName: string;
  isConfigured(): boolean;
  verifyTransaction(
    req: PaymentVerificationRequest
  ): Promise<PaymentVerificationResponse>;
}

export class ManualFallbackGatewayAdapter implements OfficialPaymentGatewayAdapter {
  constructor(public readonly providerName: string) {}

  isConfigured(): boolean {
    return false;
  }

  async verifyTransaction(
    req: PaymentVerificationRequest
  ): Promise<PaymentVerificationResponse> {
    return {
      mode: "manual_required",
      provider: req.provider,
      verified: false,
      recommendedStatus: "pending_verification",
      message: `${this.providerName} official API is not configured. Please check the merchant portal directly for ref "${req.transactionReference}" and verify manually.`,
      checkedAt: new Date().toISOString(),
    };
  }
}

export function getPaymentGatewayAdapter(
  provider: PaymentVerificationRequest["provider"]
): OfficialPaymentGatewayAdapter {
  switch (provider) {
    case "easypaisa":
      return new ManualFallbackGatewayAdapter("Easypaisa");
    case "jazzcash":
      return new ManualFallbackGatewayAdapter("JazzCash");
    default:
      return new ManualFallbackGatewayAdapter("Bank Transfer");
  }
}
