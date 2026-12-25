import { Asset, BASE_FEE, Operation, TransactionBuilder } from '@stellar/stellar-sdk';
import { StellarService } from './stellar';
import { invalidInput, withStellarErrors } from './errors';

export interface AssetInput {
  code: string;
  issuer?: string;
}

export interface OrderBookOffer {
  price_r: {
    n: number;
    d: number;
  };
  price: string;
  amount: string;
}

export interface OrderBookResponse {
  bids: OrderBookOffer[];
  asks: OrderBookOffer[];
  base: {
    asset_type: string;
    asset_code?: string;
    asset_issuer?: string;
  };
  counter: {
    asset_type: string;
    asset_code?: string;
    asset_issuer?: string;
  };
}

export interface DexOffer {
  id: string;
  pagingToken: string;
  seller: string;
  selling: {
    assetType: string;
    assetCode?: string;
    assetIssuer?: string;
  };
  buying: {
    assetType: string;
    assetCode?: string;
    assetIssuer?: string;
  };
  amount: string;
  priceR: {
    n: number;
    d: number;
  };
  price: string;
}

function toStellarAsset(input: AssetInput): Asset {
  const code = input.code.trim();
  if (!code || code.toUpperCase() === 'XLM' || code.toUpperCase() === 'NATIVE') {
    return Asset.native();
  }
  if (!input.issuer) {
    throw new Error(`Asset issuer is required for non-native asset: ${code}`);
  }
  return new Asset(code, input.issuer);
}

/**
 * Fetches the decentralized exchange (DEX) order book for a given trading pair
 * from Horizon, wrapped with retry and error mapping.
 *
 * @param selling Asset being sold (base)
 * @param buying Asset being bought (counter)
 * @returns The order book response containing bids and asks
 */
export async function getOrderBook(
  selling: AssetInput,
  buying: AssetInput
): Promise<OrderBookResponse> {
  return withStellarErrors('getOrderBook', async () => {
    const server = StellarService.getServer();
    const sellingAsset = toStellarAsset(selling);
    const buyingAsset = toStellarAsset(buying);

    const response = await StellarService.call('orderbook', () =>
      server.orderbook(sellingAsset, buyingAsset).call()
    );

    return response as unknown as OrderBookResponse;
  });
}

export interface LastTrade {
  price: string;
  baseAmount: string;
  counterAmount: string;
  timestamp: string;
}

/**
 * Fetches the most recent DEX trade for the given asset pair from Horizon, or
 * `null` when no trades have occurred yet.
 */
export async function getLastTrade(
  selling: AssetInput,
  buying: AssetInput
): Promise<LastTrade | null> {
  return withStellarErrors('getLastTrade', async () => {
    const server = StellarService.getServer();
    const sellingAsset = toStellarAsset(selling);
    const buyingAsset = toStellarAsset(buying);

    const page = await StellarService.call('trades.forAssetPair', () =>
      server.trades().forAssetPair(sellingAsset, buyingAsset).order('desc').limit(1).call()
    );

    const record = page.records[0];
    if (!record) return null;

    const n = Number(record.price?.n ?? 0);
    const d = Number(record.price?.d ?? 0);
    const price = d > 0 ? (n / d).toFixed(7) : '0.0000000';

    return {
      price,
      baseAmount: record.base_amount,
      counterAmount: record.counter_amount,
      timestamp: record.ledger_close_time,
    };
  });
}

/**
 * Lists all open DEX offers for a given Stellar account public key.
 */
export async function getAccountOffers(publicKey: string): Promise<DexOffer[]> {
  return withStellarErrors('Get account offers', async () => {
    const server = StellarService.getServer();
    const offers: DexOffer[] = [];

    let page = await StellarService.call('offers.forAccount', () =>
      server.offers().forAccount(publicKey).limit(200).call()
    );

    while (page.records.length > 0) {
      for (const record of page.records) {
        offers.push({
          id: String(record.id),
          pagingToken: record.paging_token,
          seller: record.seller,
          selling: {
            assetType: record.selling.asset_type,
            ...(record.selling.asset_type !== 'native' && {
              assetCode: record.selling.asset_code,
              assetIssuer: record.selling.asset_issuer,
            }),
          },
          buying: {
            assetType: record.buying.asset_type,
            ...(record.buying.asset_type !== 'native' && {
              assetCode: record.buying.asset_code,
              assetIssuer: record.buying.asset_issuer,
            }),
          },
          amount: record.amount,
          priceR: {
            n: record.price_r.n,
            d: record.price_r.d,
          },
          price: record.price,
        });
      }

      if (page.records.length < 200) break;
      page = await StellarService.call('offers.forAccount.next', () => page.next());
    }

    return offers;
  });
}

export const MAX_SLIPPAGE_BPS = 5_000;
const STROOPS_PER_UNIT = 10_000_000n;

function decimalToStroops(amount: string): bigint {
  const match = /^(\d+)(?:\.(\d{1,7}))?$/.exec(amount.trim());
  if (!match) {
    throw invalidInput('swap', `Invalid decimal amount: ${amount}`);
  }
  const whole = BigInt(match[1]);
  const frac = BigInt((match[2] ?? '').padEnd(7, '0'));
  return whole * STROOPS_PER_UNIT + frac;
}

function stroopsToDecimal(stroops: bigint): string {
  const whole = stroops / STROOPS_PER_UNIT;
  const frac = (stroops % STROOPS_PER_UNIT).toString().padStart(7, '0');
  return `${whole.toString()}.${frac}`;
}

/**
 * Computes the minimum acceptable destination amount for a given quote and
 * slippage tolerance in basis points (`0 <= slippageBps <= 5000`).
 */
export function computeMinReceived(destinationAmount: string, slippageBps: number): string {
  if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > MAX_SLIPPAGE_BPS) {
    throw invalidInput('swap', `slippageBps must be an integer between 0 and ${MAX_SLIPPAGE_BPS}`);
  }
  const destStroops = decimalToStroops(destinationAmount);
  const minStroops = (destStroops * BigInt(10_000 - slippageBps)) / 10_000n;
  return stroopsToDecimal(minStroops);
}

export interface SwapPathAsset {
  assetType: string;
  assetCode?: string;
  assetIssuer?: string;
}

export interface SwapQuote {
  sourceAsset: AssetInput;
  destAsset: AssetInput;
  sourceAmount: string;
  destinationAmount: string;
  minDestinationAmount: string;
  slippageBps: number;
  path: SwapPathAsset[];
}

/**
 * Queries Horizon strict-send paths for swapping `sourceAmount` of `sourceAsset`
 * into `destAsset`. Returns `null` when no liquidity path exists.
 */
export async function findStrictSendSwapQuote(params: {
  sourceAsset: AssetInput;
  destAsset: AssetInput;
  sourceAmount: string;
  slippageBps?: number;
}): Promise<SwapQuote | null> {
  const slippageBps = params.slippageBps ?? 50;
  // Validate slippage eagerly before hitting Horizon.
  computeMinReceived('1', slippageBps);

  return withStellarErrors('findStrictSendSwapQuote', async () => {
    const server = StellarService.getServer();
    const source = toStellarAsset(params.sourceAsset);
    const dest = toStellarAsset(params.destAsset);

    const response = await StellarService.call('paths.strictSend', () =>
      server.strictSendPaths(source, params.sourceAmount, [dest]).call()
    );

    const records = response.records ?? [];
    if (records.length === 0) {
      return null;
    }

    const best = records.reduce((acc, cur) =>
      decimalToStroops(cur.destination_amount) > decimalToStroops(acc.destination_amount)
        ? cur
        : acc
    );

    const path: SwapPathAsset[] = (best.path ?? []).map((hop) =>
      hop.asset_type === 'native'
        ? { assetType: 'native' }
        : {
            assetType: hop.asset_type,
            assetCode: hop.asset_code,
            assetIssuer: hop.asset_issuer,
          }
    );

    return {
      sourceAsset: params.sourceAsset,
      destAsset: params.destAsset,
      sourceAmount: params.sourceAmount,
      destinationAmount: best.destination_amount,
      minDestinationAmount: computeMinReceived(best.destination_amount, slippageBps),
      slippageBps,
      path,
    };
  });
}

export interface BuildSwapParams {
  senderPublicKey: string;
  sourceAsset: AssetInput;
  destAsset: AssetInput;
  sourceAmount: string;
  destMin: string;
  path?: SwapPathAsset[];
}

/**
 * Builds an unsigned `pathPaymentStrictSend` transaction XDR so the member's
 * wallet can review and sign the swap with an explicit minimum received bound.
 */
export async function buildUnsignedSwapTransaction(params: BuildSwapParams): Promise<string> {
  const sendAsset = toStellarAsset(params.sourceAsset);
  const destAsset = toStellarAsset(params.destAsset);
  if (decimalToStroops(params.destMin) <= 0n) {
    throw invalidInput('buildUnsignedSwapTransaction', 'destMin must be greater than zero');
  }

  const intermediatePath = (params.path ?? []).map((hop) =>
    hop.assetType === 'native'
      ? Asset.native()
      : new Asset(hop.assetCode ?? '', hop.assetIssuer ?? '')
  );

  const account = await StellarService.loadAccount(params.senderPublicKey);

  return new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: StellarService.getNetwork(),
  })
    .addOperation(
      Operation.pathPaymentStrictSend({
        sendAsset,
        sendAmount: params.sourceAmount,
        destination: params.senderPublicKey,
        destAsset,
        destMin: params.destMin,
        path: intermediatePath,
      })
    )
    .setTimeout(30)
    .build()
    .toXDR();
}
