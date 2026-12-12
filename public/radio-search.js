function normalizeRadioQuery(value) {
    return String(value || "").normalize("NFC").toLocaleLowerCase()
        .replace(/[^\p{L}\p{N}\p{M}]+/gu, " ").trim();
}

function radioQueryWords(query) {
    const words = normalizeRadioQuery(query).split(" ").filter(Boolean);
    const names = words.filter((word) => !["am", "fm", "radio"].includes(word));
    return names.length ? [...new Set(names)] : words;
}

export function matchesRadioQuery(query, ...fields) {
    const text = normalizeRadioQuery(fields.filter(Boolean).join(" "));
    const words = radioQueryWords(query);
    return words.length > 0 && words.every((word) => text.includes(word));
}

export function radioDirectorySearchTerms(query) {
    const searches = [{ name: query }];
    const name = radioQueryWords(query).sort((left, right) => left.length - right.length)
        .find((word) => word.length >= 2);
    if (name && normalizeRadioQuery(query) !== name) {
        searches.push({ name });
    } else {
        searches.push({ language: query }, { tag: query });
    }
    return searches;
}
