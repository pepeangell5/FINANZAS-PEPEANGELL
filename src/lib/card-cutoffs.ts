export type CardCutoff = {
  id: string;
  name: string;
  cutoff_day: number;
};

export const cutoffColumns = "id, name, cutoff_day";

export function normalizeCardName(name: string) {
  return name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export function cardNameWithoutSuffix(name: string) {
  return name.replace(/(?: (?:credito|debito|card|plan|fisica|virtual))+$/u, "");
}

function cardVariant(name: string) {
  return name.match(/ (credito|debito|fisica|virtual)$/u)?.[1];
}

function findCutoffByLabel(cards: CardCutoff[], label: string) {
  const name = normalizeCardName(label);
  if (!name) return undefined;

  const exact = cards.find((card) => normalizeCardName(card.name) === name);
  if (exact) return exact;

  const baseName = cardNameWithoutSuffix(name);
  const variant = cardVariant(name);
  const candidates = cards.filter((card) => {
    const cardName = normalizeCardName(card.name);
    const candidateVariant = cardVariant(cardName);
    return cardNameWithoutSuffix(cardName) === baseName &&
      (!variant || !candidateVariant || variant === candidateVariant);
  });

  if (variant) {
    const sameVariant = candidates.filter(
      (card) => cardVariant(normalizeCardName(card.name)) === variant,
    );
    if (sameVariant.length === 1) return sameVariant[0];
  }

  return candidates.length === 1 ? candidates[0] : undefined;
}

export function findPaymentCutoff(cards: CardCutoff[], concept: string, categoryName = "") {
  const categoryMatch = findCutoffByLabel(cards, categoryName);
  if (categoryMatch) return categoryMatch;

  // A less specific concept should not override a card variant named in the category.
  const category = normalizeCardName(categoryName);
  const payment = normalizeCardName(concept);
  if (cardVariant(category) && cardNameWithoutSuffix(category) === cardNameWithoutSuffix(payment)) {
    return undefined;
  }

  return findCutoffByLabel(cards, concept);
}
