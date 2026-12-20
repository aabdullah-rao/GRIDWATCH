// Compare numeric IDs and database decimal strings without losing precision.
function itemKey(id) {
  if (Number.isSafeInteger(id)) return String(id);
  if (typeof id === 'string' && /^(0|-?[1-9]\d*)$/.test(id)) return id;
  return null;
}

// Supply one permit's template items and responses. This checks completion only.
export const validateSafetyChecklist = (items, responses) => {
  if (!Array.isArray(items) || items.length === 0) {
    return ['Checklist item definitions are required.'];
  }
  if (!Array.isArray(responses)) {
    return ['Checklist responses must be an array.'];
  }

  const itemIds = new Set();
  const requiredIds = new Set();
  for (const item of items) {
    const id = itemKey(item?.safety_checklist_item_id);
    if (id === null || typeof item.is_required !== 'boolean') {
      return ['Each item needs an ID and a boolean is_required flag.'];
    }
    if (itemIds.has(id)) return ['Duplicate checklist item definition.'];
    itemIds.add(id);
    if (item.is_required) requiredIds.add(id);
  }

  const answeredIds = new Set();
  for (const response of responses) {
    const id = itemKey(response?.safety_checklist_item_id);
    if (!itemIds.has(id)) return ['Response must reference a supplied checklist item.'];
    if (answeredIds.has(id)) return ['Duplicate checklist response.'];
    if (typeof response.is_completed !== 'boolean') {
      return ['is_completed must be a boolean.'];
    }
    answeredIds.add(id);
    if (response.is_completed) requiredIds.delete(id);
  }

  if (requiredIds.size > 0) return ['All required checklist items must be completed.'];
  return [];
};
