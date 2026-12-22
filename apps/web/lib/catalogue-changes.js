// Waiting changes and earlier versions of products and categories (PRD 9.4; D-0275): the pure parts the screens share.

/** Content fields a record may simply not have. A waiting change that removed one must not show the live value in its place. */
const OPTIONAL = ['description', 'storageInstructions', 'qualityInformation', 'taxCode', 'gstRateBps', 'parentId'];

/** The record as it will be once its waiting change is published: what an edit form starts from. */
export function asEdited(record) {
  const next = record?.pendingChanges?.content;
  if (!next) return record;
  const rest = Object.fromEntries(Object.entries(record).filter(([k]) => !OPTIONAL.includes(k)));
  return { ...rest, ...next };
}

/** The fields shown when a whole version is looked at, in the order of the edit form. */
export const PRODUCT_ROWS = Object.freeze([
  'name',
  'description',
  'storageInstructions',
  'qualityInformation',
  'categoryId',
  'unitId',
  'visibility',
  'orderable',
  'serviceability',
  'imageAssetIds',
  'taxCode',
  'gstRateBps',
  'variants',
]);
export const CATEGORY_ROWS = Object.freeze(['name', 'description', 'parentId', 'sortOrder']);

/** A restore is offered for any version but the live one: bringing that one back is what "Discard changes" does. */
export const canBringBack = (version) => !version.current;

/**
 * What a customer would read for one language once the waiting change (if any) is published: the fields of the app's product page,
 * with the other language standing in for a missing one, as the app does.
 */
export function productPreview(record, language) {
  const content = asEdited(record);
  const other = language === 'en' ? 'hi' : 'en';
  const pick = (b) => b?.[language] || b?.[other] || '';
  return {
    name: pick(content.name),
    sku: content.sku ?? '',
    unitCode: content.unitCode ?? '',
    description: pick(content.description),
    storage: pick(content.storageInstructions),
    quality: pick(content.qualityInformation),
    variants: (content.variants ?? []).map((v) => pick(v.name) || v.code),
    pictures: content.imageAssetIds ?? [],
  };
}
