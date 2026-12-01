import { getSellerOrders } from "../services/sellerOrders.js";

// Queries only the latest 1 order at the database level for efficient polling
// without doing full-table scans.
export const getLatestOrder = async (req, res, next) => {
  try {
    const { orders } = await getSellerOrders(req.seller.id, { limit: 1 });
    const latest = orders[0];
    return res.json({
      success: true,
      data: latest ? { id: latest.id, createdAt: latest.created_at } : null,
    });
  } catch (error) {
    return next(error);
  }
};
