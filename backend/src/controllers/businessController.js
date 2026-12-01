import { supabase } from "../config/supabase.js";

const table = "seller_applications";
const REQUIRE_APPROVED = false;
const APPROVED_STATUSES = ["approved"];
const EDITABLE_TAX_IDS = false;
const PAN_PATTERN = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const GSTIN_PATTERN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

const profileFields = "id, status, full_name, business_name, store_name, store_type, store_description, pan_number, gst_number, address_line1, city, state, pin_code, country";
const profileFieldsWithSubCategory = `${profileFields}, sub_category`;

const toBusiness = (seller) => ({
  businessName: seller?.business_name || "",
  storeName: seller?.store_name || "",
  storeType: seller?.store_type || "",
  subCategory: seller?.sub_category || "",
  storeDescription: seller?.store_description || "",
  panNumber: seller?.pan_number || "",
  gstNumber: seller?.gst_number || "",
  address1: seller?.address_line1 || "",
  city: seller?.city || "",
  state: seller?.state || "",
  pinCode: seller?.pin_code || "",
  country: seller?.country || "India",
});

const normaliseText = (value) => String(value ?? "").trim().replace(/\s+/g, " ");

const findSeller = async (sellerId) => {
  const result = await supabase
    .from(table)
    .select(profileFieldsWithSubCategory)
    .eq("id", sellerId)
    .maybeSingle();
  if (!result.error) return { data: result.data, hasSubCategory: true };
  // Keep existing sellers' profiles readable until migration 014 (sub_category) is deployed.
  if (result.error.code !== "42703" && result.error.code !== "PGRST204") throw result.error;
  const { data, error } = await supabase.from(table).select(profileFields).eq("id", sellerId).maybeSingle();
  if (error) throw error;
  return { data, hasSubCategory: false };
};

const addTextField = (body, field, column, min, max, errors, payload, { allowEmpty = false } = {}) => {
  if (!Object.hasOwn(body, field)) return;
  if (body[field] === null || (allowEmpty && body[field] === "")) {
    payload[column] = allowEmpty ? (body[field] === "" ? "" : null) : null;
    return;
  }
  if (typeof body[field] !== "string") {
    errors[field] = "Enter a text value.";
    return;
  }
  const value = normaliseText(body[field]);
  if ((value.length === 0 && !allowEmpty) || (value.length > 0 && (value.length < min || value.length > max))) {
    errors[field] = allowEmpty
      ? `Must be empty or between ${min} and ${max} characters.`
      : `Must be between ${min} and ${max} characters.`;
    return;
  }
  payload[column] = value;
};

const duplicateField = (error) => {
  const detail = `${error?.message || ""} ${error?.details || ""}`.toLowerCase();
  if (detail.includes("store_name")) return "storeName";
  if (detail.includes("store_type")) return "storeType";
  if (detail.includes("pan_number")) return "panNumber";
  if (detail.includes("gst_number")) return "gstNumber";
  return "businessName";
};

const validateTaxIdsWhenEnabled = async (body, sellerId, errors, payload) => {
  if (!EDITABLE_TAX_IDS) return;

  const requested = [];
  for (const [field, column, pattern, label] of [
    ["panNumber", "pan_number", PAN_PATTERN, "PAN"],
    ["gstNumber", "gst_number", GSTIN_PATTERN, "GSTIN"],
  ]) {
    if (!Object.hasOwn(body, field)) continue;
    if (typeof body[field] !== "string") {
      errors[field] = `Enter a valid ${label}.`;
      continue;
    }
    const value = normaliseText(body[field]).toUpperCase();
    if (value && !pattern.test(value)) {
      errors[field] = `Enter a valid ${label}.`;
      continue;
    }
    payload[column] = value;
    if (value) requested.push({ field, column, value, label });
  }

  for (const item of requested) {
    const { data, error } = await supabase.from(table).select("id").eq(item.column, item.value).neq("id", sellerId).limit(1);
    if (error) throw error;
    if (data?.length) errors[item.field] = `This ${item.label} is already in use.`;
  }
};

export const getBusiness = async (req, res) => {
  try {
    const { data: seller } = await findSeller(req.seller.id);
    if (!seller) return res.status(404).json({ success: false, message: "No seller profile is linked to this account." });
    return res.json({ success: true, data: toBusiness(seller) });
  } catch (error) {
    console.error("Unable to get business information:", error);
    return res.status(500).json({ success: false, message: "Unable to load business information. Please try again." });
  }
};

export const updateBusiness = async (req, res) => {
  try {
    const { data: seller, hasSubCategory } = await findSeller(req.seller.id);
    if (!seller) return res.status(404).json({ success: false, message: "No seller profile is linked to this account." });
    if (REQUIRE_APPROVED && !APPROVED_STATUSES.includes(seller.status)) {
      return res.status(403).json({ success: false, message: "Your account must be approved before you can edit business information." });
    }

    const body = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {};
    const errors = {};
    const payload = {};

    // Explicit allowlist: absent fields are preserved, including business_name.
    addTextField(body, "businessName", "business_name", 2, 150, errors, payload, { allowEmpty: true });
    addTextField(body, "storeName", "store_name", 2, 100, errors, payload);
    addTextField(body, "storeType", "store_type", 2, 100, errors, payload, { allowEmpty: true });
    if (hasSubCategory) {
      addTextField(body, "subCategory", "sub_category", 2, 100, errors, payload, { allowEmpty: true });
    }
    addTextField(body, "storeDescription", "store_description", 0, 1000, errors, payload, { allowEmpty: true });
    addTextField(body, "address1", "address_line1", 2, 300, errors, payload, { allowEmpty: true });
    addTextField(body, "city", "city", 2, 100, errors, payload, { allowEmpty: true });
    addTextField(body, "state", "state", 2, 100, errors, payload, { allowEmpty: true });
    addTextField(body, "pinCode", "pin_code", 3, 12, errors, payload, { allowEmpty: true });
    addTextField(body, "country", "country", 2, 100, errors, payload, { allowEmpty: true });
    await validateTaxIdsWhenEnabled(body, seller.id, errors, payload);

    if (Object.keys(errors).length) return res.status(400).json({ success: false, message: "Please correct the highlighted fields.", errors });

    payload.updated_at = new Date().toISOString();

    const selectFields = hasSubCategory ? profileFieldsWithSubCategory : profileFields;

    let { data: updated, error } = await supabase
      .from(table)
      .update(payload)
      .eq("id", seller.id)
      .select(selectFields)
      .single();

    // Fallback: If sub_category is not deployed on Supabase (error 42703 or PGRST204),
    // retry update without sub_category so save changes succeeds without throwing 500.
    if (error && (error.code === "PGRST204" || error.code === "42703") && payload.sub_category !== undefined) {
      delete payload.sub_category;
      const retryResult = await supabase
        .from(table)
        .update(payload)
        .eq("id", seller.id)
        .select(profileFields)
        .single();
      updated = retryResult.data;
      error = retryResult.error;
    }

    if (error) throw error;

    return res.json({ success: true, message: "Business information updated successfully.", data: toBusiness(updated) });
  } catch (error) {
    if (error?.code === "23505") {
      const field = duplicateField(error);
      return res.status(409).json({ success: false, message: "A conflicting business value already exists.", errors: { [field]: "A conflicting value already exists." } });
    }
    console.error("Unable to update business information:", error);
    return res.status(500).json({ success: false, message: "Unable to update business information. Please try again." });
  }
};
