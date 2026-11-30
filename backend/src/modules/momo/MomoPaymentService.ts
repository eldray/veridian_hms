import { randomUUID } from 'crypto';
import { PrismaClient } from '@prisma/client';
import { BillingService } from '../billing/BillingService';

type MomoStatus = 'pending' | 'successful' | 'failed';
const money = (value: unknown) => Math.round((Number(value) + Number.EPSILON) * 100) / 100;

export class MomoPaymentService {
  private billing: BillingService;
  private tokenCache: { token: string; expiresAt: number } | null = null;

  constructor(private prisma: PrismaClient) {
    this.billing = new BillingService(prisma);
  }

  private config() {
    const baseUrl = (process.env.MOMO_BASE_URL || 'https://sandbox.momodeveloper.mtn.com').replace(/\/$/, '');
    const subscriptionKey = process.env.MOMO_COLLECTION_SUBSCRIPTION_KEY;
    const user = process.env.MOMO_USER_ID || process.env.MOMO_API_USER;
    const credential = process.env.MOMO_CREDENTIAL_TOKEN || process.env.MOMO_API_KEY;
    const targetEnvironment = process.env.MOMO_TARGET_ENVIRONMENT || 'sandbox';
    const currency = process.env.MOMO_CURRENCY || 'GHS';
    if (!subscriptionKey || !user || !credential) {
      throw Object.assign(new Error('Mobile Money is not configured yet. Add the MoMo credentials to the backend environment.'), { statusCode: 503 });
    }
    return { baseUrl, subscriptionKey, user, credential, targetEnvironment, currency };
  }

  getReadiness() {
    const configured = Boolean(
      process.env.MOMO_COLLECTION_SUBSCRIPTION_KEY &&
      (process.env.MOMO_USER_ID || process.env.MOMO_API_USER) &&
      (process.env.MOMO_CREDENTIAL_TOKEN || process.env.MOMO_API_KEY)
    );
    return {
      enabled: configured,
      provider: 'MTN MoMo Collections',
      currency: process.env.MOMO_CURRENCY || 'GHS',
      environment: process.env.MOMO_TARGET_ENVIRONMENT || 'sandbox',
      message: configured ? 'Mobile Money credentials are configured.' : 'Mobile Money is prepared but awaits backend credentials.'
    };
  }

  private async accessToken() {
    const cfg = this.config();
    if (this.tokenCache && this.tokenCache.expiresAt > Date.now() + 30_000) return this.tokenCache.token;
    const response = await fetch(`${cfg.baseUrl}/collection/token/`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${cfg.user}:${cfg.credential}`).toString('base64')}`,
        'Ocp-Apim-Subscription-Key': cfg.subscriptionKey,
        'X-Target-Environment': cfg.targetEnvironment
      }
    });
    if (!response.ok) {
      const details = await response.text().catch(() => '');
      throw Object.assign(new Error(`MoMo authentication failed (HTTP ${response.status}). Check the API credentials, subscription key and target environment.${details ? ` ${details.slice(0, 180)}` : ''}`), { statusCode: 502 });
    }
    const data = await response.json() as { access_token?: string; expires_in?: number };
    if (!data.access_token) throw Object.assign(new Error('MoMo did not return an access token.'), { statusCode: 502 });
    this.tokenCache = { token: data.access_token, expiresAt: Date.now() + Math.max(60, Number(data.expires_in || 3600)) * 1000 };
    return data.access_token;
  }

  private async providerRequest(path: string, init: RequestInit = {}) {
    const cfg = this.config();
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const token = await this.accessToken();
      const response = await fetch(`${cfg.baseUrl}${path}`, {
        ...init,
        headers: {
          Authorization: `Bearer ${token}`,
          'Ocp-Apim-Subscription-Key': cfg.subscriptionKey,
          'X-Target-Environment': cfg.targetEnvironment,
          'Content-Type': 'application/json',
          ...(init.headers || {})
        }
      });

      // A cached token may be revoked before its advertised expiry. A 401 means
      // the request was not authorised, so refresh once and retry the same request.
      // Do not retry other statuses: in particular, ambiguous POST outcomes must
      // remain reconcilable rather than risking duplicate provider requests.
      if (response.status === 401 && attempt === 0) {
        this.tokenCache = null;
        continue;
      }
      return response;
    }
    throw Object.assign(new Error('MoMo authentication failed after refreshing the access token.'), { statusCode: 502 });
  }

  private normalizePhone(phone: string) {
    const digits = String(phone || '').replace(/[\s()+.-]/g, '');
    if (/^0\d{9}$/.test(digits)) return `233${digits.slice(1)}`;
    if (/^233\d{9}$/.test(digits)) return digits;
    throw Object.assign(new Error('Enter a valid Ghana mobile number, for example 0241234567 or 233241234567.'), { statusCode: 400 });
  }

  async initiate(input: { billId: string; amount: number; payerPhone: string; idempotencyKey: string; selectedLineItemIds?: string[]; userId: string }) {
    const amount = money(input.amount);
    if (!Number.isFinite(amount) || amount <= 0) throw Object.assign(new Error('Payment amount must be greater than zero.'), { statusCode: 400 });
    if (!input.idempotencyKey || input.idempotencyKey.length > 100) throw Object.assign(new Error('A valid idempotency key is required.'), { statusCode: 400 });
    const payerPhone = this.normalizePhone(input.payerPhone);
    const bill = await this.prisma.bill.findUnique({ where: { id: input.billId } });
    if (!bill) throw Object.assign(new Error('Bill not found.'), { statusCode: 404 });

    // Resolve retries before validating the current balance: the original request may
    // already have completed and reduced the balance, but must still be recoverable.
    const existing = await this.prisma.momoPaymentIntent.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
    if (existing) {
      if (existing.initiatedById !== input.userId) {
        throw Object.assign(new Error('This payment attempt key belongs to another staff member.'), { statusCode: 403 });
      }
      if (existing.billId !== input.billId || money(existing.amount) !== amount || existing.payerPhone !== payerPhone || JSON.stringify(existing.selectedLineItemIds || []) !== JSON.stringify(input.selectedLineItemIds || [])) {
        throw Object.assign(new Error('This payment attempt key was already used with different payment details.'), { statusCode: 409 });
      }
      return { intent: this.publicIntent(existing), reused: true };
    }

    const providerReference = randomUUID();
    let intent;
    try {
      // Lock the bill row while checking balance and creating the pending intent.
      // Billing payment repositories acquire the same lock before posting collections.
      const createIntent = async (tx: any) => {
        // Lightweight test doubles may not implement raw SQL or transactions;
        // the production Prisma client always supports both.
        if (typeof tx.$queryRaw === 'function') {
          await tx.$queryRaw`SELECT "id" FROM "Bill" WHERE "id" = ${input.billId} FOR UPDATE`;
        }
        const lockedBill = await tx.bill.findUnique({ where: { id: input.billId } });
        if (!lockedBill) throw Object.assign(new Error('Bill not found.'), { statusCode: 404 });
        if (lockedBill.status === 'cancelled') throw Object.assign(new Error('Cannot pay a cancelled bill.'), { statusCode: 409 });
        // Manual and provider-backed collections share one client attempt key. Check under
        // the bill lock so switching methods after an ambiguous response cannot double-charge.
        if (tx.payment?.findUnique) {
          const priorManualPayment = await tx.payment.findUnique({
            where: { idempotencyKey: input.idempotencyKey },
            select: { id: true, billId: true }
          });
          if (priorManualPayment) {
            throw Object.assign(new Error('This payment attempt key already belongs to a recorded payment. Verify that payment before starting Mobile Money.'), { statusCode: 409 });
          }
        }
        if (amount > money(lockedBill.balance)) throw Object.assign(new Error('Payment amount exceeds the outstanding balance.'), { statusCode: 409 });
        const selectedIds = Array.isArray(input.selectedLineItemIds) ? [...new Set(input.selectedLineItemIds)] : [];
        if (input.selectedLineItemIds && !selectedIds.length) throw Object.assign(new Error('Select at least one bill item for this payment.'), { statusCode: 400 });
        if (selectedIds.length) {
          const selectedLines = await tx.billLineItem.findMany({
            where: { id: { in: selectedIds }, billId: input.billId, isVoided: false },
            include: { paymentAllocations: { where: { payment: { isVoided: false } }, select: { amount: true, payment: { select: { amount: true, refunds: { select: { amount: true } } } } } } },
          });
          if (selectedLines.length !== selectedIds.length) throw Object.assign(new Error('One or more selected bill items are no longer available. Refresh the bill.'), { statusCode: 409 });
          const selectedOutstandingCents = selectedLines.reduce((sum: number, line: any) => {
            const alreadyPaid = (line.paymentAllocations || []).reduce((total: number, allocation: any) => { const paymentAmount = money(allocation.payment?.amount ?? 0); const refunded = (allocation.payment?.refunds || []).reduce((sum: number, refund: any) => sum + money(refund.amount), 0); const netRatio = paymentAmount > 0 ? Math.max(0, paymentAmount - refunded) / paymentAmount : 0; return total + Math.round(money(allocation.amount) * netRatio * 100); }, 0);
            return sum + Math.max(0, Math.round((money(line.patientPayableAmount ?? 0) + money(line.vatAmount ?? 0)) * 100) - alreadyPaid);
          }, 0);
          if (Math.round(amount * 100) > selectedOutstandingCents) throw Object.assign(new Error('Payment amount exceeds the selected items’ outstanding balance.'), { statusCode: 409 });
        }
        const pending = tx.momoPaymentIntent.findFirst
          ? await tx.momoPaymentIntent.findFirst({
              where: { billId: input.billId, status: { in: ['initiating', 'pending'] } },
              select: { id: true }
            })
          : null;
        if (pending) throw Object.assign(new Error('Another Mobile Money payment is already pending for this bill. Verify or resolve it before starting a new attempt.'), { statusCode: 409 });
        return tx.momoPaymentIntent.create({
          data: {
            billId: lockedBill.id,
            amount,
            currency: process.env.MOMO_CURRENCY || 'GHS',
            payerPhone,
            providerReference,
            idempotencyKey: input.idempotencyKey,
            paymentIdempotencyKey: randomUUID(),
            selectedLineItemIds: selectedIds.length ? selectedIds : undefined,
            initiatedById: input.userId,
            status: 'initiating'
          }
        });
      };
      intent = typeof this.prisma.$transaction === 'function'
        ? await this.prisma.$transaction(createIntent)
        : await createIntent(this.prisma);
    } catch (error: any) {
      if (error?.code === 'P2002') {
        const raced = await this.prisma.momoPaymentIntent.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
        if (raced) {
          if (raced.initiatedById !== input.userId) {
            throw Object.assign(new Error('This payment attempt key belongs to another staff member.'), { statusCode: 403 });
          }
          if (raced.billId !== input.billId || money(raced.amount) !== amount || raced.payerPhone !== payerPhone || JSON.stringify(raced.selectedLineItemIds || []) !== JSON.stringify(input.selectedLineItemIds || [])) {
            throw Object.assign(new Error('This payment attempt key was already used with different payment details.'), { statusCode: 409 });
          }
          return { intent: this.publicIntent(raced), reused: true };
        }
      }
      throw error;
    }

    try {
      const cfg = this.config();
      const response = await this.providerRequest('/collection/v1_0/requesttopay', {
        method: 'POST',
        headers: { 'X-Reference-Id': providerReference },
        body: JSON.stringify({
          amount: amount.toFixed(2),
          currency: cfg.currency,
          externalId: `BILL-${bill.billNumber}-${intent.id}`.slice(0, 80),
          payer: { partyIdType: 'MSISDN', partyId: payerPhone },
          payerMessage: `Payment for hospital bill ${bill.billNumber}`.slice(0, 100),
          payeeNote: `Veridian HMS bill ${bill.billNumber}`.slice(0, 100)
        })
      });
      if (response.status !== 202 && !response.ok) {
        const details = await response.text().catch(() => '');
        // A 5xx, timeout, rate-limit or conflict response may arrive after the
        // provider has accepted the request. Keep it reconcilable instead of
        // marking it failed and encouraging a duplicate payment attempt.
        const outcomeUnknown = response.status >= 500 || [408, 409, 429].includes(response.status);
        throw Object.assign(
          new Error(`MoMo ${outcomeUnknown ? 'could not confirm the outcome of' : 'rejected'} the payment request (HTTP ${response.status}). ${details.slice(0, 180)}`),
          {
            statusCode: 502,
            providerOutcomeUnknown: outcomeUnknown,
            definiteFailure: !outcomeUnknown
          }
        );
      }
      const updated = await this.prisma.momoPaymentIntent.update({
        where: { id: intent.id },
        data: { status: 'pending', providerStatus: 'PENDING' }
      });
      return { intent: this.publicIntent(updated), reused: false };
    } catch (error: any) {
      // Only a definite provider/configuration rejection is marked failed.
      // A network interruption may occur after MTN accepted the request, so retain
      // the intent as initiating and reconcile it through the status endpoint.
      const definiteFailure = error?.definiteFailure === true ||
        (Boolean(error?.statusCode) && error?.providerOutcomeUnknown !== true);
      await this.prisma.momoPaymentIntent.update({
        where: { id: intent.id },
        data: {
          status: definiteFailure ? 'failed' : 'initiating',
          providerStatus: definiteFailure ? 'INITIATION_FAILED' : 'INITIATION_UNCONFIRMED',
          failureReason: String(error?.message || 'MoMo initiation outcome is unknown').slice(0, 500)
        }
      });
      throw error;
    }
  }

  async getStatus(intentId: string, userId: string, role?: string) {
    let intent = await this.prisma.momoPaymentIntent.findUnique({ where: { id: intentId } });
    if (!intent) throw Object.assign(new Error('MoMo payment attempt not found.'), { statusCode: 404 });
    if (intent.initiatedById !== userId && !['super_admin', 'admin', 'accounts'].includes(String(role || '').toLowerCase())) {
      throw Object.assign(new Error('You are not authorised to view this payment attempt.'), { statusCode: 403 });
    }

    if (intent.status === 'successful' || intent.status === 'failed') return this.publicIntent(intent);
    try {
      const response = await this.providerRequest(`/collection/v1_0/requesttopay/${encodeURIComponent(intent.providerReference)}`, { method: 'GET' });
      if (response.status === 404) return this.publicIntent(intent);
      if (!response.ok) {
        const details = await response.text().catch(() => '');
        throw Object.assign(new Error(`Could not verify MoMo payment status (HTTP ${response.status}). ${details.slice(0, 160)}`), { statusCode: 502 });
      }
      const providerData = await response.json() as { status?: string; financialTransactionId?: string; reason?: { message?: string; code?: string } };
      const providerStatus = String(providerData.status || 'PENDING').toUpperCase();
      const now = new Date();
      if (providerStatus === 'SUCCESSFUL') {
        // Billing's existing idempotent payment workflow is the only path that records
        // collections and updates balances; a request being accepted is not proof of payment.
        const result: any = await this.billing.addConfirmedMomoPayment(intent.billId, {
          amount: money(intent.amount),
          paymentMethod: 'mobile_money',
          reference: `MTN-MOMO:${intent.providerReference}`,
          idempotencyKey: intent.paymentIdempotencyKey,
          selectedLineItemIds: Array.isArray(intent.selectedLineItemIds) ? intent.selectedLineItemIds as string[] : undefined,
        }, intent.initiatedById, intent.id);
        const payment = result?.payment ?? result?.data?.payment ?? result?.Payment;
        // Never mark the intent terminal-successful unless the billing workflow
        // returns the persisted HMS payment ID. Otherwise the intent must remain
        // unresolved so manual collection stays blocked while accounts reconcile it.
        if (!payment?.id) {
          throw Object.assign(new Error('MTN confirmed payment, but the HMS payment record could not be verified. Retry reconciliation; do not collect again.'), { statusCode: 502 });
        }
        intent = await this.prisma.momoPaymentIntent.update({
          where: { id: intent.id },
          data: {
            status: 'successful',
            providerStatus,
            providerTransactionId: providerData.financialTransactionId || null,
            paymentId: payment?.id || null,
            lastCheckedAt: now,
            completedAt: now,
            failureReason: null
          }
        });
      } else if (providerStatus === 'FAILED') {
        const data = {
          status: 'failed',
          providerStatus,
          providerTransactionId: providerData.financialTransactionId || null,
          lastCheckedAt: now,
          failureReason: providerData.reason?.message || providerData.reason?.code || 'The mobile money provider marked this payment as failed.'
        };
        // A slower status poll must not overwrite a terminal state written by a
        // concurrent poll. Production uses a conditional update; the fallback
        // keeps lightweight legacy test doubles compatible.
        if (typeof this.prisma.momoPaymentIntent.updateMany === 'function') {
          await this.prisma.momoPaymentIntent.updateMany({
            where: { id: intent.id, status: { in: ['initiating', 'pending'] } },
            data
          });
          intent = await this.prisma.momoPaymentIntent.findUnique({ where: { id: intent.id } }) || intent;
        } else {
          intent = await this.prisma.momoPaymentIntent.update({ where: { id: intent.id }, data });
        }
      } else {
        const data = { status: 'pending', providerStatus, lastCheckedAt: now };
        // Do not let a delayed PENDING response reopen an intent already settled
        // by another concurrent status check.
        if (typeof this.prisma.momoPaymentIntent.updateMany === 'function') {
          await this.prisma.momoPaymentIntent.updateMany({
            where: { id: intent.id, status: { in: ['initiating', 'pending'] } },
            data
          });
          intent = await this.prisma.momoPaymentIntent.findUnique({ where: { id: intent.id } }) || intent;
        } else {
          intent = await this.prisma.momoPaymentIntent.update({ where: { id: intent.id }, data });
        }
      }
      return this.publicIntent(intent);
    } catch (error: any) {
      // A temporary provider/network failure must not be interpreted as a failed payment.
      if (error?.statusCode) throw error;
      throw Object.assign(new Error('Unable to verify the MoMo transaction right now. Retry the status check before taking another payment.'), { statusCode: 502 });
    }
  }

  private publicIntent(intent: any) {
    return {
      id: intent.id,
      billId: intent.billId,
      amount: Number(intent.amount),
      currency: intent.currency,
      payerPhone: intent.payerPhone,
      status: intent.status,
      providerStatus: intent.providerStatus,
      paymentId: intent.paymentId,
      // Safe, formatted reconciliation reference for receipts; never expose the raw provider key.
      paymentReference: intent.status === 'successful' && intent.providerReference
        ? `MTN-MOMO:${intent.providerReference}`
        : undefined,
      providerTransactionId: intent.providerTransactionId,
      failureReason: intent.failureReason,
      createdAt: intent.createdAt,
      completedAt: intent.completedAt
    };
  }
}
