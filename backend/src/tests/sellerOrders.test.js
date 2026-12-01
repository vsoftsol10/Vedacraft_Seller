import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock supabase to satisfy top-level import in sellerOrders.js
vi.mock("../config/supabase.js", () => ({
  supabase: {
    from: vi.fn(),
  },
}));

import { supabase } from "../config/supabase.js";
import { orderItems, matchedSellerItems, fetchSellerOrdersByProductIds, getSellerOrders } from "../services/sellerOrders.js";

describe("sellerOrders Service Unit Tests (VED-06 / VED-01)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("orderItems parser", () => {
    it("should return items array as-is if already an array", () => {
      const arr = [{ id: "1" }, { id: "2" }];
      expect(orderItems(arr)).toBe(arr);
    });

    it("should parse stringified JSON items safely", () => {
      const json = JSON.stringify([{ id: "p1" }]);
      expect(orderItems(json)).toEqual([{ id: "p1" }]);
    });

    it("should return empty array on invalid JSON or null", () => {
      expect(orderItems("not-a-json")).toEqual([]);
      expect(orderItems(null)).toEqual([]);
      expect(orderItems(undefined)).toEqual([]);
    });
  });

  describe("matchedSellerItems filter", () => {
    it("should filter only items belonging to the seller's productIds set", () => {
      const order = {
        items: [
          { id: "my-prod-1", name: "Pottery" },
          { id: "other-seller-prod", name: "Silk Shawl" },
          { id: "my-prod-2", name: "Brass Lamp" },
        ],
      };

      const myProductIds = new Set(["my-prod-1", "my-prod-2"]);
      const matched = matchedSellerItems(order, myProductIds);

      expect(matched.length).toBe(2);
      expect(matched.map((item) => item.id)).toEqual(["my-prod-1", "my-prod-2"]);
    });

    it("should return empty array if order contains no products for this seller", () => {
      const order = {
        items: [{ id: "stranger-prod" }],
      };
      const myProductIds = new Set(["my-prod-1"]);
      expect(matchedSellerItems(order, myProductIds)).toEqual([]);
    });
  });

  describe("fetchSellerOrdersByProductIds DB-level filtering", () => {
    it("should return empty array immediately without querying DB if productIds is empty", async () => {
      const result = await fetchSellerOrdersByProductIds([]);
      expect(result).toEqual([]);
      expect(supabase.from).not.toHaveBeenCalled();
    });

    it("should use .contains for single product ID query", async () => {
      const mockQuery = {
        select: vi.fn().mockReturnThis(),
        contains: vi.fn().mockReturnThis(),
        order: vi.fn().mockReturnThis(),
        then: vi.fn((resolve) => resolve({ data: [{ id: "order-1" }], error: null })),
      };
      // Make it awaitable / thenable
      mockQuery[Symbol.toStringTag] = "Promise";

      supabase.from = vi.fn().mockReturnValue(mockQuery);

      const result = await fetchSellerOrdersByProductIds(["prod-single-1"]);

      expect(supabase.from).toHaveBeenCalledWith("orders");
      expect(mockQuery.contains).toHaveBeenCalledWith("items", JSON.stringify([{ id: "prod-single-1" }]));
      expect(result).toEqual([{ id: "order-1" }]);
    });

    it("should use .or with items.cs for multiple product IDs", async () => {
      const mockQuery = {
        select: vi.fn().mockReturnThis(),
        or: vi.fn().mockReturnThis(),
        order: vi.fn().mockReturnThis(),
        then: vi.fn((resolve) => resolve({ data: [{ id: "order-2" }], error: null })),
      };

      supabase.from = vi.fn().mockReturnValue(mockQuery);

      const result = await fetchSellerOrdersByProductIds(["prod-1", "prod-2"]);

      expect(supabase.from).toHaveBeenCalledWith("orders");
      expect(mockQuery.or).toHaveBeenCalledWith('items.cs.[{"id":"prod-1"}],items.cs.[{"id":"prod-2"}]');
      expect(result).toEqual([{ id: "order-2" }]);
    });
  });

  describe("getSellerOrders isolation & multi-seller calculation", () => {
    it("should return empty orders immediately if seller has no products in seller_products", async () => {
      const mockProductsQuery = {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockResolvedValue({ data: [], error: null }),
      };
      supabase.from = vi.fn().mockReturnValue(mockProductsQuery);

      const result = await getSellerOrders("seller-with-no-products");

      expect(result.orders).toEqual([]);
      expect(result.productIds.size).toBe(0);
      expect(result.total).toBe(0);
      expect(supabase.from).toHaveBeenCalledWith("seller_products");
      expect(supabase.from).not.toHaveBeenCalledWith("orders");
    });

    it("should isolate only the seller's items in multi-seller shared orders", async () => {
      // 1. Seller has 1 product
      const mockProductsQuery = {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockResolvedValue({ data: [{ id: "seller-1-prod" }], error: null }),
      };

      // 2. Orders query returns a multi-seller order
      const mockOrdersQuery = {
        select: vi.fn().mockReturnThis(),
        contains: vi.fn().mockReturnThis(),
        order: vi.fn().mockReturnThis(),
        then: vi.fn((resolve) =>
          resolve({
            data: [
              {
                id: "shared-order-1",
                product: "Combined Cart",
                item_count: 5,
                total: 5000,
                items: [
                  { id: "seller-1-prod", name: "Handmade Scented Candle", quantity: 2, sellingPrice: 300 },
                  { id: "seller-2-prod", name: "Diamond Ring", quantity: 3, sellingPrice: 1400 },
                ],
              },
            ],
            error: null,
          })
        ),
      };

      supabase.from = vi.fn((table) => {
        if (table === "seller_products") return mockProductsQuery;
        if (table === "orders") return mockOrdersQuery;
        return {};
      });

      const { orders } = await getSellerOrders("seller-1");

      expect(orders.length).toBe(1);
      const sellerOrder = orders[0];

      // Verification of multi-seller data isolation:
      // Seller 1 only sees their candle (quantity 2, price 300) -> total 600
      expect(sellerOrder.product).toBe("Handmade Scented Candle");
      expect(sellerOrder.item_count).toBe(2);
      expect(sellerOrder.total).toBe(600);
      expect(sellerOrder.items.length).toBe(1);
      expect(sellerOrder.items[0].id).toBe("seller-1-prod");

      // Seller 2's diamond ring must NOT be exposed
      expect(JSON.stringify(sellerOrder.items)).not.toContain("seller-2-prod");
      expect(JSON.stringify(sellerOrder.items)).not.toContain("Diamond Ring");
    });
  });
});
