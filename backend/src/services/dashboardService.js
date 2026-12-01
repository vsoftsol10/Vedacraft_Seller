import { supabase } from "../config/supabase.js";
import { fetchSellerOrdersByProductIds, matchedSellerItems } from "./sellerOrders.js";

const productsTable = "seller_products";
const reviewsTable = "product_reviews";
const cache = new Map();
const CACHE_TTL_MS = 15_000;
const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const number = (value) => Number(value) || 0;
const isCancelled = (status) => ["cancelled", "canceled", "returned"].includes(String(status || "").toLowerCase());

const percentChange = (current, previous) => {
  if (!previous) return current ? 100 : 0;
  return Math.round(((current - previous) / previous) * 100);
};

const buildDashboard = async (sellerId) => {
  const { data: products, error: productsError } = await supabase
    .from(productsTable)
    .select("id, product_name, category, stock_quantity, low_stock_alert, selling_price")
    .eq("seller_id", sellerId);
  if (productsError) throw productsError;
  const sellerProducts = products ?? [];
  const productById = new Map(sellerProducts.map((product) => [product.id, product]));
  const productIds = sellerProducts.map((product) => product.id);

  if (!productIds.length) {
    return {
      stats: {
        totalRevenue: 0,
        totalOrders: 0,
        totalProducts: 0,
        storeRating: 0,
        revenueChange: 0,
        ordersChange: 0,
      },
      revenueTrend: months.map((month) => ({ month, value: 0 })),
      categorySales: Object.fromEntries(months.map((month) => [month, []])),
      recentOrders: [],
      topProducts: [],
      lowStock: [],
    };
  }

  // Fetch only this seller's orders via DB-level JSONB containment, plus product reviews
  const [matchingOrders, reviewsResult] = await Promise.all([
    fetchSellerOrdersByProductIds(productIds, {
      select: "id, order_number, items, status, total, address, created_at",
    }),
    supabase.from(reviewsTable).select("rating").in("product_id", productIds),
  ]);
  if (reviewsResult.error) throw reviewsResult.error;

  const orders = (matchingOrders ?? []).map((order) => {
    const matchedItems = matchedSellerItems(order, new Set(productIds));
    if (!matchedItems.length) return null;
    const revenue = matchedItems.reduce((sum, item) => {
      const product = productById.get(item.id);
      const unitPrice = number(item.sellingPrice ?? item.selling_price ?? item.price ?? product?.selling_price);
      return sum + unitPrice * Math.max(1, number(item.quantity) || 1);
    }, 0);
    return { ...order, matchedItems, revenue };
  }).filter(Boolean);

  const validOrders = orders.filter((order) => !isCancelled(order.status));
  const now = new Date();
  const thisMonth = validOrders.filter((order) => { const date = new Date(order.created_at); return date.getUTCFullYear() === now.getUTCFullYear() && date.getUTCMonth() === now.getUTCMonth(); });
  const previousMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const lastMonth = validOrders.filter((order) => { const date = new Date(order.created_at); return date.getUTCFullYear() === previousMonth.getUTCFullYear() && date.getUTCMonth() === previousMonth.getUTCMonth(); });
  const totalRevenue = validOrders.reduce((sum, order) => sum + order.revenue, 0);
  const averageRating = reviewsResult.data?.length
    ? reviewsResult.data.reduce((sum, review) => sum + number(review.rating), 0) / reviewsResult.data.length
    : 0;

  const monthlyRevenue = new Array(12).fill(0);
  const categoryRevenueByMonth = months.map(() => new Map());
  const productPerformance = new Map();
  for (const order of validOrders) {
    const date = new Date(order.created_at);
    const isCurrentYear = date.getUTCFullYear() === now.getUTCFullYear();
    const monthIndex = date.getUTCMonth();
    if (isCurrentYear) monthlyRevenue[monthIndex] += order.revenue;
    for (const item of order.matchedItems) {
      const product = productById.get(item.id);
      if (!product) continue;
      const quantity = Math.max(1, number(item.quantity) || 1);
      const revenue = number(item.sellingPrice ?? item.selling_price ?? item.price ?? product.selling_price) * quantity;
      const category = product.category || "Uncategorized";
      if (isCurrentYear) {
        const monthMap = categoryRevenueByMonth[monthIndex];
        monthMap.set(category, (monthMap.get(category) ?? 0) + revenue);
      }
      const performance = productPerformance.get(product.id) ?? { name: product.product_name, sold: 0, revenue: 0 };
      performance.sold += quantity;
      performance.revenue += revenue;
      productPerformance.set(product.id, performance);
    }
  }

  const categorySales = Object.fromEntries(months.map((month, index) => {
    const monthMap = categoryRevenueByMonth[index];
    const monthTotal = [...monthMap.values()].reduce((sum, value) => sum + value, 0);
    const top = [...monthMap.entries()]
      .sort(([, left], [, right]) => right - left)
      .slice(0, 4)
      .map(([name, value]) => ({ name, value: Math.round(value * 100) / 100, percent: monthTotal ? Math.round((value / monthTotal) * 100) : 0 }));
    return [month, top];
  }));

  return {
    stats: {
      totalRevenue,
      totalOrders: validOrders.length,
      totalProducts: sellerProducts.length,
      storeRating: Number(averageRating.toFixed(1)),
      revenueChange: percentChange(thisMonth.reduce((sum, order) => sum + order.revenue, 0), lastMonth.reduce((sum, order) => sum + order.revenue, 0)),
      ordersChange: percentChange(thisMonth.length, lastMonth.length),
    },
    revenueTrend: months.map((month, index) => ({ month, value: Math.round(monthlyRevenue[index] * 100) / 100 })),
    categorySales,
    recentOrders: orders.slice(0, 5).map((order) => {
      const address = typeof order.address === "object" && order.address ? order.address : {};
      return { id: order.order_number || `#${String(order.id).slice(0, 8).toUpperCase()}`, customer: address.fullName || "Customer", amount: order.revenue || number(order.total), status: order.status || "Placed", date: order.created_at };
    }),
    topProducts: [...productPerformance.values()].sort((left, right) => right.revenue - left.revenue).slice(0, 3),
    lowStock: sellerProducts.filter((product) => number(product.stock_quantity) <= number(product.low_stock_alert)).sort((left, right) => number(left.stock_quantity) - number(right.stock_quantity)).slice(0, 5).map((product) => ({ name: product.product_name, stock: number(product.stock_quantity) })),
  };
};

export const getDashboard = (sellerId) => {
  const current = cache.get(sellerId);
  if (current && current.expiresAt > Date.now()) return current.value;
  const value = buildDashboard(sellerId);
  cache.set(sellerId, { value, expiresAt: Date.now() + CACHE_TTL_MS });
  value.catch(() => { if (cache.get(sellerId)?.value === value) cache.delete(sellerId); });
  return value;
};
