import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, Search } from "lucide-react";
import { getProducts } from "../api/productapi";
import { createOffer, fetchOffers, updateOffer } from "../api/offerapi";

const inputBase = "h-[46px] rounded-md border bg-white px-2.5 text-sm text-gray-900 placeholder:text-gray-400 focus:border-amber-400 focus:outline-none focus:ring-4 focus:ring-amber-400/25";
const clean = (value) => String(value ?? "").trim().replace(/\s+/g, " ");
const errorMessage = (error, isEditing) =>
  error?.response?.data?.message || (isEditing ? "Unable to update the offer. Please try again." : "Unable to create the offer. Please try again.");

const kolkataDateTimeFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

const toDateTimeLocal = (value) => {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const parts = Object.fromEntries(
    kolkataDateTimeFormatter
      .formatToParts(date)
      .filter(({ type }) => type !== "literal")
      .map(({ type, value: part }) => [type, part]),
  );
  const hour = parts.hour === "24" ? "00" : parts.hour;
  return `${parts.year}-${parts.month}-${parts.day}T${hour}:${parts.minute}`;
};

const fetchAllSellerProducts = async () => {
  const firstPage = await getProducts({ page: 1, limit: 100 });
  const items = [...(firstPage.data ?? [])];
  const totalPages = Math.max(Number(firstPage.pagination?.pages) || 1, 1);
  if (totalPages > 1) {
    const rest = await Promise.all(
      Array.from({ length: totalPages - 1 }, (_, index) => getProducts({ page: index + 2, limit: 100 })),
    );
    rest.forEach((response) => items.push(...(response.data ?? [])));
  }
  return items;
};

function validate(values) {
  const errors = {};
  if (!clean(values.offerName)) errors.offerName = "Offer name is required.";
  else if (clean(values.offerName).length > 100) errors.offerName = "Offer name must be 100 characters or fewer.";
  if (values.description.length > 300) errors.description = "Description can be up to 300 characters.";
  const value = Number(values.discountValue);
  if (!values.discountValue.trim() || !Number.isFinite(value) || value <= 0) errors.discountValue = "Enter a discount value greater than 0.";
  else if (values.discountType === "percentage" && value > 100) errors.discountValue = "Percentage discount cannot exceed 100.";
  if (!values.startDate) errors.startDate = "Start date is required.";
  if (values.endDate && new Date(values.endDate) <= new Date(values.startDate)) errors.endDate = "End date must be after start date.";
  if (values.scope === "select_products" && values.productIds.length === 0) errors.productIds = "Select at least one product.";
  return errors;
}

export default function CreateOffer() {
  const navigate = useNavigate();
  const { id } = useParams();
  const isEditing = Boolean(id);
  const [values, setValues] = useState({ offerName: "", description: "", discountType: "percentage", discountValue: "", scope: "all_products", productIds: [], startDate: "", endDate: "" });
  const [products, setProducts] = useState([]);
  const [activeOffers, setActiveOffers] = useState([]);
  const [editedOfferIsActive, setEditedOfferIsActive] = useState(true);
  const [productSearch, setProductSearch] = useState("");
  const [loadingInitial, setLoadingInitial] = useState(isEditing);
  const [notFound, setNotFound] = useState(false);
  const [productsError, setProductsError] = useState("");
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [serverError, setServerError] = useState("");

  useEffect(() => {
    let active = true;
    Promise.all([fetchAllSellerProducts(), fetchOffers()]).then(([allProducts, offersResponse]) => {
      if (!active) return;
      const allOffers = offersResponse.data ?? [];
      setProducts(allProducts);
      setActiveOffers(allOffers.filter((offer) => offer.status === "Active" && offer.id !== id));

      if (id) {
        const existing = allOffers.find((offer) => offer.id === id);
        if (!existing) {
          setNotFound(true);
          setServerError("Offer not found.");
          return;
        }
        setEditedOfferIsActive(Boolean(existing.isActive));
        setValues({
          offerName: existing.offerName ?? "",
          description: existing.description ?? "",
          discountType: existing.discountType ?? "percentage",
          discountValue: existing.discountValue != null ? String(existing.discountValue) : "",
          scope: existing.scope ?? "all_products",
          productIds: Array.isArray(existing.productIds) ? existing.productIds : [],
          startDate: toDateTimeLocal(existing.startDate),
          endDate: toDateTimeLocal(existing.endDate),
        });
      }
    }).catch(() => {
      if (active) setProductsError("Unable to load products or offers. Try again before selecting products.");
    }).finally(() => {
      if (active) setLoadingInitial(false);
    });
    return () => { active = false; };
  }, [id]);

  const handleChange = (event) => {
    const { name, value } = event.target;
    setValues((previous) => ({ ...previous, [name]: value }));
    setErrors((previous) => ({ ...previous, [name]: undefined }));
    setServerError("");
  };
  const toggleProduct = (productId) => {
    setValues((previous) => ({ ...previous, productIds: previous.productIds.includes(productId) ? previous.productIds.filter((itemId) => itemId !== productId) : [...previous.productIds, productId] }));
    setErrors((previous) => ({ ...previous, productIds: undefined }));
  };
  const checkConflicts = !isEditing || editedOfferIsActive;
  const hasAllProductsOffer = checkConflicts && activeOffers.some((offer) => offer.scope === "all_products");
  const productIdsInActiveOffers = useMemo(
    () => (checkConflicts ? new Set(activeOffers.flatMap((offer) => offer.productIds ?? [])) : new Set()),
    [activeOffers, checkConflicts],
  );
  const filteredProducts = useMemo(() => {
    const term = productSearch.trim().toLowerCase();
    if (!term) return products;
    return products.filter((product) =>
      `${product.productName ?? ""} ${product.productId ?? ""} ${product.inventory?.sku ?? ""}`.toLowerCase().includes(term),
    );
  }, [products, productSearch]);
  const eligibleFilteredIds = useMemo(
    () => filteredProducts.filter((product) => !(hasAllProductsOffer || productIdsInActiveOffers.has(product.id))).map((product) => product.id),
    [filteredProducts, hasAllProductsOffer, productIdsInActiveOffers],
  );
  const selectAllEligible = () => {
    if (!eligibleFilteredIds.length) return;
    setValues((previous) => ({ ...previous, productIds: [...new Set([...previous.productIds, ...eligibleFilteredIds])] }));
    setErrors((previous) => ({ ...previous, productIds: undefined }));
  };
  const clearSelectedProducts = () => {
    setValues((previous) => ({ ...previous, productIds: [] }));
    setErrors((previous) => ({ ...previous, productIds: undefined }));
  };
  const handleSubmit = async () => {
    const found = validate(values);
    setErrors(found);
    if (Object.keys(found).length) return;
    setSaving(true);
    setServerError("");
    try {
      const payload = {
        ...values,
        offerName: clean(values.offerName),
        description: clean(values.description) || null,
        discountValue: Number(values.discountValue),
        productIds: values.scope === "select_products" ? values.productIds : [],
        startDate: values.startDate ? new Date(values.startDate).toISOString() : null,
        endDate: values.endDate ? new Date(values.endDate).toISOString() : null,
      };
      if (isEditing) {
        await updateOffer(id, payload);
        navigate("/settings/offers", { state: { successMessage: "Offer updated successfully" } });
      } else {
        await createOffer(payload);
        navigate("/settings/offers", { state: { successMessage: "Offer created successfully" } });
      }
    } catch (error) { setServerError(errorMessage(error, isEditing)); }
    finally { setSaving(false); }
  };

  if (loadingInitial) {
    return <div className="flex max-w-[1100px] flex-col gap-5 pb-8 pt-2">
      <button type="button" onClick={() => navigate("/settings/offers")} className="flex w-fit cursor-pointer items-center gap-2 border-0 bg-transparent p-0 text-lg font-semibold text-gray-900"><ArrowLeft size={18} /> Edit Offer</button>
      <div className="rounded-[14px] border border-gray-200 bg-white p-6 text-sm text-gray-500">Loading offer details...</div>
    </div>;
  }

  if (notFound) {
    return <div className="flex max-w-[1100px] flex-col gap-5 pb-8 pt-2">
      <button type="button" onClick={() => navigate("/settings/offers")} className="flex w-fit cursor-pointer items-center gap-2 border-0 bg-transparent p-0 text-lg font-semibold text-gray-900"><ArrowLeft size={18} /> Edit Offer</button>
      <div className="rounded-[14px] border border-red-200 bg-red-50 p-5 text-sm text-red-700" role="alert">{serverError || "Offer not found."}</div>
    </div>;
  }

  return <div className="flex max-w-[1100px] flex-col gap-5 pb-8 pt-2">
    <button type="button" onClick={() => navigate("/settings/offers")} className="flex w-fit cursor-pointer items-center gap-2 border-0 bg-transparent p-0 text-lg font-semibold text-gray-900"><ArrowLeft size={18} /> {isEditing ? "Edit Offer" : "Create Offer"}</button>
    <section className="flex flex-col gap-4 rounded-[14px] border border-gray-200 bg-white px-3 pb-5 pt-4"><h2 className="m-0 text-[15px] font-bold text-gray-900">Offer Details</h2><div className="grid grid-cols-1 gap-4 md:grid-cols-2"><div className="flex flex-col gap-1.5"><label htmlFor="offerName" className="text-base text-gray-900">Offer Name<span className="text-red-600"> *</span></label><input id="offerName" name="offerName" value={values.offerName} onChange={handleChange} maxLength={100} className={`${inputBase} ${errors.offerName ? "border-red-600" : "border-gray-300"}`} />{errors.offerName && <p className="m-0 text-xs text-red-600">{errors.offerName}</p>}</div><div className="flex flex-col gap-1.5"><label htmlFor="description" className="text-base text-gray-900">Offer Description</label><textarea id="description" name="description" value={values.description} onChange={handleChange} maxLength={300} rows={3} className="resize-y rounded-md border border-gray-300 px-2.5 py-2.5 text-sm" /><p className="m-0 text-right text-xs text-gray-500">{values.description.length}/300</p>{errors.description && <p className="m-0 text-xs text-red-600">{errors.description}</p>}</div></div></section>
    <section className="flex flex-col gap-4 rounded-[14px] border border-gray-200 bg-white px-3 pb-5 pt-4"><h2 className="m-0 text-[15px] font-bold text-gray-900">Discount Details</h2><div className="grid grid-cols-1 gap-4 md:grid-cols-2"><div className="flex flex-col gap-1.5"><label htmlFor="discountType">Discount Type</label><select id="discountType" name="discountType" value={values.discountType} onChange={handleChange} className={`${inputBase} border-gray-300`}><option value="percentage">Percentage</option><option value="fixed">Flat Amount</option></select></div><div className="flex flex-col gap-1.5"><label htmlFor="discountValue">Discount Value</label><input id="discountValue" name="discountValue" value={values.discountValue} onChange={handleChange} inputMode="decimal" className={`${inputBase} ${errors.discountValue ? "border-red-600" : "border-gray-300"}`} />{errors.discountValue && <p className="m-0 text-xs text-red-600">{errors.discountValue}</p>}</div></div></section>
    <section className="flex flex-col gap-4 rounded-[14px] border border-gray-200 bg-white px-3 pb-5 pt-4"><h2 className="m-0 text-[15px] font-bold text-gray-900">Offer Period</h2><div className="grid grid-cols-1 gap-4 md:grid-cols-2"><div className="flex flex-col gap-1.5"><label htmlFor="startDate">Start date</label><input id="startDate" name="startDate" type="datetime-local" value={values.startDate} onChange={handleChange} className={`${inputBase} ${errors.startDate ? "border-red-600" : "border-gray-300"}`} />{errors.startDate && <p className="m-0 text-xs text-red-600">{errors.startDate}</p>}</div><div className="flex flex-col gap-1.5"><label htmlFor="endDate">End date <span className="text-gray-500">(optional)</span></label><input id="endDate" name="endDate" type="datetime-local" value={values.endDate} onChange={handleChange} className={`${inputBase} ${errors.endDate ? "border-red-600" : "border-gray-300"}`} />{errors.endDate && <p className="m-0 text-xs text-red-600">{errors.endDate}</p>}</div></div></section>
    <section className="flex flex-col gap-3 rounded-[14px] border border-gray-200 bg-white px-3 pb-5 pt-4"><h2 className="m-0 text-[15px] font-bold text-gray-900">Applicable On</h2><p className="m-0 text-xs text-gray-500">A product can belong to only one active offer.</p><div className="flex gap-6"><label className="flex cursor-pointer items-center gap-1.5"><input type="radio" name="scope" value="all_products" checked={values.scope === "all_products"} onChange={handleChange} className="accent-green-700" />All Products</label><label className="flex cursor-pointer items-center gap-1.5"><input type="radio" name="scope" value="select_products" checked={values.scope === "select_products"} onChange={handleChange} className="accent-green-700" />Select Products</label></div>{values.scope === "select_products" && <div className="flex flex-col gap-2"><div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"><label className="flex h-10 flex-1 items-center gap-2 rounded border border-gray-200 bg-white px-3"><Search size={15} className="shrink-0 text-gray-400" /><input type="text" value={productSearch} onChange={(event) => setProductSearch(event.target.value)} placeholder="Search products by name, ID, or SKU" className="w-full border-0 bg-transparent text-sm text-gray-900 placeholder:text-gray-400 focus:outline-none" /></label><div className="flex items-center gap-2 text-xs"><span className="font-medium text-gray-600">{values.productIds.length} selected</span><button type="button" onClick={selectAllEligible} disabled={eligibleFilteredIds.length === 0} className="cursor-pointer rounded border border-gray-200 bg-white px-2.5 py-1.5 font-medium text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50">Select all</button><button type="button" onClick={clearSelectedProducts} disabled={values.productIds.length === 0} className="cursor-pointer rounded border border-gray-200 bg-white px-2.5 py-1.5 font-medium text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50">Clear</button></div></div><div className="max-h-60 overflow-y-auto rounded border border-gray-200 p-2">{productsError ? <p className="m-1 text-sm text-red-600">{productsError}</p> : products.length === 0 ? <p className="m-1 text-sm text-gray-500">No products available.</p> : filteredProducts.length === 0 ? <p className="m-1 text-sm text-gray-500">No products match your search.</p> : filteredProducts.map((product) => { const unavailable = hasAllProductsOffer || productIdsInActiveOffers.has(product.id); return <label key={product.id} className={`flex items-center justify-between gap-2 rounded px-2 py-1.5 ${unavailable ? "cursor-not-allowed opacity-50" : "cursor-pointer hover:bg-gray-50"}`}><span className="flex min-w-0 items-center gap-2"><input type="checkbox" disabled={unavailable} checked={values.productIds.includes(product.id)} onChange={() => toggleProduct(product.id)} className="accent-green-700" /><span className="truncate text-sm text-gray-900">{product.productName}</span></span><span className="shrink-0 text-xs text-gray-500">{unavailable ? "Already in an active offer" : product.productId}</span></label>; })}</div></div>}{errors.productIds && <p className="m-0 text-xs text-red-600">{errors.productIds}</p>}</section>
    {serverError && <p className="m-0 text-sm text-red-600">{serverError}</p>}<div className="flex flex-col-reverse gap-4 md:flex-row md:justify-end"><button type="button" onClick={() => navigate("/settings/offers")} disabled={saving} className="h-12 w-full cursor-pointer rounded border border-gray-900 bg-white text-base font-semibold text-gray-900 md:w-[180px]">Cancel</button><button type="button" onClick={handleSubmit} disabled={saving} className="h-12 w-full cursor-pointer rounded border border-green-700 bg-green-700 text-base font-semibold text-white disabled:opacity-60 md:w-[180px]">{saving ? (isEditing ? "Saving..." : "Creating...") : (isEditing ? "Save Changes" : "Create Offer")}</button></div>
  </div>;
}
