import { supabase } from "../config/supabase.js";

const ordersTable = "orders";
const productsTable = "seller_products";

export const orderItems = (items) => {
  if (Array.isArray(items)) return items;
  try { return JSON.parse(items || "[]"); } catch { return []; }
};

export const matchedSellerItems = (order, productIds) =>
  orderItems(order.items).filter((item) => productIds.has(item.id));

// Database-level filtering for orders containing specific product IDs.
// Uses PostgreSQL JSONB containment (`items @> '[{"id":"..."}]'`) via Supabase PostgREST
// to avoid full-table scans. Supports batched chunking for sellers with many products.
export const fetchSellerOrdersByProductIds = async (productIds, {
  select = "id, order_number, created_at, status, delivered_at, items, address, total, payment_method, product, item_count",
  limit,
  offset,
  since,
  order = { column: "created_at", ascending: false },
} = {}) => {
  const ids = Array.isArray(productIds) ? productIds : Array.from(productIds ?? []);
  if (!ids.length) return [];

  // PostgREST URL length is safe up to 40 UUIDs per query
  const CHUNK_SIZE = 40;
  const chunks = [];
  for (let i = 0; i < ids.length; i += CHUNK_SIZE) {
    chunks.push(ids.slice(i, i + CHUNK_SIZE));
  }

  const fetchChunk = async (chunk) => {
    let query = supabase.from(ordersTable).select(select);

    if (chunk.length === 1) {
      query = query.contains("items", JSON.stringify([{ id: chunk[0] }]));
    } else {
      const orFilter = chunk.map((id) => `items.cs.[{"id":"${id}"}]`).join(",");
      query = query.or(orFilter);
    }

    if (since) {
      query = query.gte("created_at", since);
    }

    if (order) {
      query = query.order(order.column, { ascending: order.ascending });
    }

    // Apply limit/offset directly if there's only 1 chunk
    if (chunks.length === 1) {
      if (typeof offset === "number" && offset > 0) {
        query = query.range(offset, offset + (limit || 50) - 1);
      } else if (typeof limit === "number" && limit > 0) {
        query = query.limit(limit);
      }
    }

    const { data, error } = await query;
    if (error) throw error;
    return data ?? [];
  };

  const chunkResults = await Promise.all(chunks.map(fetchChunk));

  // If only 1 chunk and sliced at DB level, return immediately
  if (chunks.length === 1 && (typeof limit === "number" || typeof offset === "number")) {
    return chunkResults[0];
  }

  // Deduplicate orders across chunks (e.g. if order has items from multiple chunks)
  const seen = new Set();
  const merged = [];
  for (const list of chunkResults) {
    for (const item of list) {
      if (!seen.has(item.id)) {
        seen.add(item.id);
        merged.push(item);
      }
    }
  }

  // Preserve sort order across merged chunks
  if (order) {
    merged.sort((a, b) => {
      const valA = new Date(a[order.column] ?? 0).getTime();
      const valB = new Date(b[order.column] ?? 0).getTime();
      return order.ascending ? valA - valB : valB - valA;
    });
  }

  if (typeof offset === "number" || typeof limit === "number") {
    const start = offset || 0;
    const end = limit ? start + limit : undefined;
    return merged.slice(start, end);
  }

  return merged;
};

// Orders do not have a seller_id. Seller ownership is derived from the product
// snapshots captured in each order's `items` array.
//
// Security & Performance:
// 1. Fetches this seller's products first. If zero products, returns empty array without querying orders.
// 2. Uses DB-level JSONB containment filter on `orders.items` to only retrieve orders with matching products.
// 3. For multi-seller orders, narrows `items` to only products belonging to this seller.
// 4. Calculates sellerTotal, sellerProduct and item_count for this seller's slice only.
export const getSellerOrders = async (sellerId, options = {}) => {
  const { data: products, error: productsError } = await supabase
    .from(productsTable)
    .select("id")
    .eq("seller_id", sellerId);

  if (productsError) throw productsError;

  const productIds = new Set((products ?? []).map(({ id }) => id));
  if (productIds.size === 0) {
    return { productIds, orders: [], total: 0 };
  }

  let offset = options.offset;
  if (typeof options.page === "number" && options.page > 0 && typeof options.limit === "number" && options.limit > 0) {
    offset = (options.page - 1) * options.limit;
  }

  const rawOrders = await fetchSellerOrdersByProductIds(productIds, {
    limit: options.limit,
    offset,
    since: options.since,
    select: options.select || "id, order_number, created_at, status, delivered_at, items, address, total, payment_method, product, item_count",
  });

  const sellerOrders = (rawOrders ?? [])
    .filter((order) => matchedSellerItems(order, productIds).length > 0)
    .map((order) => {
      const items = matchedSellerItems(order, productIds);
      const names = items.map((item) => item.name || item.product_name).filter(Boolean);
      const sellerProduct = names.length > 1
        ? `${names[0]} + ${names.length - 1} more`
        : names[0] || order.product || "Product";
      const sellerItemCount = items.reduce((sum, item) => sum + (Number(item.quantity) || 1), 0);
      const sellerTotal = items.reduce(
        (sum, item) => sum + (Number(item.sellingPrice ?? item.price) || 0) * (Number(item.quantity) || 1),
        0
      );

      return {
        ...order,
        // Replace full cart attributes with this seller's own slice:
        // never show another seller's product name, line items, quantity, or total.
        product: sellerProduct,
        item_count: sellerItemCount,
        total: Math.round(sellerTotal * 100) / 100,
        items,
      };
    });

  return { productIds, orders: sellerOrders, total: sellerOrders.length };
};
