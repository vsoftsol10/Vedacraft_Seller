import { useCallback, useEffect, useRef, useState } from "react";
import { fetchBusiness, parseBusinessApiError, saveBusiness } from "../api/businessapi";
import { BUSINESS_CATEGORIES, categoryValue } from "../constants/businessCategories";
import EditActions from "../components/settings/EditActions";
import ReadOnlyField from "../components/settings/ReadOnlyField";

const EMPTY = { businessName: "", storeName: "", storeType: "", subCategory: "", gstNumber: "", panNumber: "", businessType: "Individual", storeDescription: "", city: "", state: "", pinCode: "", country: "India", address1: "" };
const SAVED_FIELDS = ["businessName", "storeName", "storeType", "subCategory", "storeDescription", "gstNumber", "panNumber", "address1", "city", "state", "pinCode", "country"];
const inputBase = "h-12 rounded-md border border-gray-300 bg-white px-2.5 text-sm text-gray-900 outline-none focus:border-[#2b7a1d] focus:ring-4 focus:ring-[#e4f4e2]";
const clean = (value) => String(value ?? "").trim().replace(/\s+/g, " ");
const toFormValues = (data) => ({ ...EMPTY, businessName: data?.businessName ?? "", storeName: data?.storeName ?? "", storeType: categoryValue(data?.storeType), subCategory: data?.subCategory ?? "", storeDescription: data?.storeDescription ?? "", panNumber: data?.panNumber ?? "", gstNumber: data?.gstNumber ?? "", address1: data?.address1 ?? "", city: data?.city ?? "", state: data?.state ?? "", pinCode: data?.pinCode ?? "", country: data?.country ?? "India" });

function validate(values) {
  const errors = {};
  if (clean(values.businessName) && (clean(values.businessName).length < 2 || clean(values.businessName).length > 150)) errors.businessName = "Business name must be 2-150 characters.";
  if (clean(values.storeName) && (clean(values.storeName).length < 2 || clean(values.storeName).length > 100)) errors.storeName = "Store name must be 2-100 characters.";
  if (!clean(values.storeType)) errors.storeType = "Select a business category.";
  if (clean(values.subCategory) && (clean(values.subCategory).length < 2 || clean(values.subCategory).length > 100)) errors.subCategory = "Sub category must be 2-100 characters when provided.";
  if (String(values.storeDescription ?? "").length > 1000) errors.storeDescription = "Description can be up to 1000 characters.";
  if (clean(values.address1) && (clean(values.address1).length < 2 || clean(values.address1).length > 300)) errors.address1 = "Address must be 2-300 characters.";
  if (clean(values.city) && (clean(values.city).length < 2 || clean(values.city).length > 100)) errors.city = "City must be 2-100 characters.";
  if (clean(values.state) && (clean(values.state).length < 2 || clean(values.state).length > 100)) errors.state = "State must be 2-100 characters.";
  if (clean(values.pinCode) && (clean(values.pinCode).length < 3 || clean(values.pinCode).length > 12)) errors.pinCode = "Pin code must be 3-12 characters.";
  if (clean(values.country) && (clean(values.country).length < 2 || clean(values.country).length > 100)) errors.country = "Country must be 2-100 characters.";
  return errors;
}

export default function BusinessInformation() {
  const [saved, setSaved] = useState(EMPTY); const [values, setValues] = useState(EMPTY); const [errors, setErrors] = useState({}); const [loading, setLoading] = useState(true); const [loadFailed, setLoadFailed] = useState(false); const [editing, setEditing] = useState(false); const [saving, setSaving] = useState(false); const [banner, setBanner] = useState(null);
  const editButtonRef = useRef(null); const firstInputRef = useRef(null);
  const apply = useCallback((data) => { const next = toFormValues(data); setSaved(next); setValues(next); setErrors({}); setLoadFailed(false); }, []);
  const load = useCallback(async () => { setLoading(true); setLoadFailed(false); try { apply(await fetchBusiness()); } catch (error) { setLoadFailed(true); setBanner({ type: "error", text: parseBusinessApiError(error).message }); } finally { setLoading(false); } }, [apply]);
  useEffect(() => { load(); }, [load]);
  const dirty = SAVED_FIELDS.some((field) => values[field] !== saved[field]);
  const focusEdit = () => requestAnimationFrame(() => editButtonRef.current?.focus());
  const beginEdit = () => { setValues(saved); setErrors({}); setBanner(null); setEditing(true); requestAnimationFrame(() => firstInputRef.current?.focus()); };
  const cancel = () => { if (dirty && !window.confirm("Discard your changes?")) return; setValues(saved); setErrors({}); setEditing(false); setBanner(null); focusEdit(); };
  const change = (event) => { const { name, value } = event.target; setValues((current) => ({ ...current, [name]: value })); setErrors((current) => ({ ...current, [name]: undefined })); };
  const save = async () => {
    const found = validate(values);
    setErrors(found);
    if (Object.keys(found).length || saving) {
      if (Object.keys(found).length) {
        setBanner({ type: "error", text: "Please fix the highlighted fields before saving." });
      }
      return;
    }
    setSaving(true);
    setBanner(null);
    try {
      apply(await saveBusiness(values));
      setEditing(false);
      setBanner({ type: "success", text: "Business information updated successfully." });
      focusEdit();
    } catch (error) {
      const parsed = parseBusinessApiError(error);
      setErrors((current) => ({ ...current, ...parsed.fieldErrors }));
      setBanner({ type: "error", text: parsed.message });
    } finally {
      setSaving(false);
    }
  };
  const input = ({ label, name, required, optional, locked, hint, textarea, maxLength }) => <div className="flex flex-col gap-1.5"><label htmlFor={name} className="text-sm text-gray-900">{label}{required && <span className="text-red-600"> *</span>}{optional && <span className="text-gray-700"> (optional)</span>}</label>{textarea ? <textarea id={name} name={name} value={values[name]} onChange={change} maxLength={maxLength} rows={4} className={"min-h-24 resize-y py-2 " + inputBase} /> : <input ref={name === "businessName" ? firstInputRef : undefined} id={name} name={name} value={values[name]} onChange={change} disabled={locked} maxLength={maxLength} className={inputBase} />}{hint && <p className="m-0 text-xs text-gray-500">{hint}</p>}{errors[name] && <p className="m-0 text-xs text-red-600" role="alert">{errors[name]}</p>}</div>;
  const actions = <div ref={editButtonRef}><EditActions editing={editing} saving={saving} onEdit={beginEdit} onSave={save} onCancel={cancel} /></div>;
  const heading = (title, right) => <div className="mb-5 flex items-center justify-between gap-3 border-b border-[#eee] pb-3"><h2 className="m-0 text-base font-semibold text-[#222]">{title}</h2>{right}</div>;
  if (loading) return <div className="max-w-[1100px] pb-8 pt-2"><h1 className="m-0 text-[26px] font-bold text-gray-900 sm:text-[32px]">Business Information</h1><p className="mt-4 text-sm text-gray-500">Loading business information…</p></div>;
  if (loadFailed) return <div className="max-w-[1100px] pb-8 pt-2"><h1 className="m-0 text-[26px] font-bold text-gray-900 sm:text-[32px]">Business Information</h1><p className="mt-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{banner?.text || "Unable to load business information."}</p><button type="button" onClick={load} className="mt-3 rounded border border-gray-900 bg-white px-4 py-2 text-sm font-semibold">Retry</button></div>;
  return <div className="flex max-w-[1100px] flex-col gap-4 pb-8 pt-1"><header><h1 className="m-0 text-[26px] font-bold text-gray-900 sm:text-[32px]">Business Information</h1><p className="mb-0 mt-1 text-sm text-gray-800">Manage your personal and store profile information.</p></header>{banner && <p className={"m-0 rounded-md px-3 py-2 text-sm " + (banner.type === "success" ? "border border-green-200 bg-green-50 text-green-800" : "border border-red-200 bg-red-50 text-red-700")} role={banner.type === "error" ? "alert" : "status"}>{banner.text}</p>}<section className="rounded-xl border border-gray-200 bg-white p-3">{heading("Store Details", actions)}{editing ? <><div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">{input({ label: "Business Name", name: "businessName", optional: true, maxLength: 150 })}{input({ label: "Store Name", name: "storeName", required: true, maxLength: 100 })}<div className="flex flex-col gap-1.5"><label htmlFor="storeType" className="text-sm text-gray-900">Business Category<span className="text-red-600"> *</span></label><select id="storeType" name="storeType" value={values.storeType} onChange={change} className={inputBase}><option value="">Select business category</option>{!BUSINESS_CATEGORIES.includes(values.storeType) && values.storeType && <option value={values.storeType}>{values.storeType}</option>}{BUSINESS_CATEGORIES.map((category) => <option key={category} value={category}>{category}</option>)}</select>{errors.storeType && <p className="m-0 text-xs text-red-600" role="alert">{errors.storeType}</p>}</div>{input({ label: "Sub Category", name: "subCategory", optional: true, maxLength: 100 })}</div><div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">{input({ label: "GST Number", name: "gstNumber", optional: true, locked: true, hint: "Verified at approval. Contact support to change." })}{input({ label: "PAN Number", name: "panNumber", optional: true, locked: true, hint: "Verified at approval. Contact support to change." })}</div><div className="mt-3">{input({ label: "Store Description", name: "storeDescription", optional: true, textarea: true, maxLength: 1000 })}</div></> : <dl className="grid grid-cols-1 gap-x-8 gap-y-5 sm:grid-cols-2 lg:grid-cols-3"><ReadOnlyField label="Business Name" value={saved.businessName} /><ReadOnlyField label="Store Name" value={saved.storeName} /><ReadOnlyField label="Business Category" value={saved.storeType} /><ReadOnlyField label="Sub Category (optional)" value={saved.subCategory} /><ReadOnlyField label="GST Number (optional)" value={saved.gstNumber} hint="Verified at approval. Contact support to change." /><ReadOnlyField label="PAN Number" value={saved.panNumber} hint="Verified at approval. Contact support to change." /><ReadOnlyField label="Store Description" value={saved.storeDescription} className="lg:col-span-3" /></dl>}</section><section className="rounded-xl border border-gray-200 bg-white p-3">{heading("Business Address")}{editing ? <div className="grid grid-cols-1 gap-3 md:grid-cols-2">{input({ label: "City", name: "city", optional: true, maxLength: 100 })}{input({ label: "State", name: "state", optional: true, maxLength: 100 })}{input({ label: "Pin code", name: "pinCode", optional: true, maxLength: 12 })}{input({ label: "Country", name: "country", optional: true, maxLength: 100 })}<div className="md:col-span-2">{input({ label: "Address 1", name: "address1", optional: true, textarea: true, maxLength: 300 })}</div></div> : <dl className="grid grid-cols-1 gap-x-8 gap-y-5 sm:grid-cols-2 lg:grid-cols-3"><ReadOnlyField label="City" value={saved.city} /><ReadOnlyField label="State" value={saved.state} /><ReadOnlyField label="Pin code" value={saved.pinCode} /><ReadOnlyField label="Country" value={saved.country} /><ReadOnlyField label="Address 1" value={saved.address1} className="sm:col-span-2 lg:col-span-3" /></dl>}</section></div>;
}
