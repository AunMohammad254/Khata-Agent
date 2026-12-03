import type { Customer, ReminderTone } from "./types";

export const MAX_PKR_AMOUNT = 1_000_000;

export function validateAmount(raw: unknown): number {
  const num = typeof raw === "string" ? Number(raw.replace(/[,_\s]/g, "")) : Number(raw);
  if (!Number.isFinite(num) || !Number.isInteger(num)) {
    throw new Error("Amount must be a whole PKR integer.");
  }
  if (num < 1 || num > MAX_PKR_AMOUNT) {
    throw new Error(`Amount must be between 1 and ${MAX_PKR_AMOUNT.toLocaleString("en-PK")} PKR.`);
  }
  return num;
}

export function normalizePhone(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw.replace(/[^\d+]/g, "");
  if (!cleaned) return undefined;
  if (cleaned.startsWith("03") && cleaned.length === 11) {
    return `+92${cleaned.slice(1)}`;
  }
  if (cleaned.startsWith("923") && cleaned.length === 12) {
    return `+${cleaned}`;
  }
  if (cleaned.startsWith("+") && cleaned.length >= 10 && cleaned.length <= 15) {
    return cleaned;
  }
  if (/^\d{10,15}$/.test(cleaned)) {
    return `+${cleaned}`;
  }
  return undefined;
}

export function buildWhatsAppLink(phone: string | undefined, message: string): string {
  const encoded = encodeURIComponent(message);
  const normalized = normalizePhone(phone);
  if (!normalized) {
    return `https://wa.me/?text=${encoded}`;
  }
  const digits = normalized.replace(/\D/g, "");
  return `https://wa.me/${digits}?text=${encoded}`;
}

const HONORIFIC_REGEX =
  /\b(bhai|bhaai|sahab|sahib|saab|baji|apa|aapa|ji|jee|chacha|uncle|aunty|aunti|janab|miyan|mian|ustad)\b/gi;

const URDU_HONORIFIC_REGEX = /(بھائی|بھائ|صاحب|باجی|آپا|جی|چچا|انکل|آنٹی|استاد)/g;

const URDU_TO_ROMAN_NAMES: Record<string, string> = {
  "احمد": "ahmed",
  "علی": "ali",
  "بلال": "bilal",
  "عثمان": "usman",
  "طارق": "tariq",
  "یاسمین": "yasmeen",
  "عمر": "umar",
  "عمران": "imran",
  "کامران": "kamran",
  "سلمان": "salman",
  "فاطمہ": "fatima",
  "عائشہ": "ayesha",
  "زینب": "zainab",
  "حسن": "hassan",
  "حسین": "hussain",
  "کاشف": "kashif",
  "ندیم": "nadeem",
  "وسیم": "waseem",
  "رضوان": "rizwan",
  "شاہد": "shahid",
  "دودھ والا": "doodh wala",
  "دودھ": "doodh",
  "درزی": "tailor",
  "ٹیلر": "tailor",
  "کریانہ": "kiryana",
  "بیکر": "baker",
  "آٹو": "auto",
};

const ROMAN_SPELLING_EQUIV: Array<[RegExp, string]> = [
  [/\bahmad\b/g, "ahmed"],
  [/\bmohammad\b|\bmuhammad\b|\bmohd\b/g, "muhammad"],
  [/\byasmin\b/g, "yasmeen"],
  [/\bhasan\b/g, "hassan"],
  [/\bhusain\b/g, "hussain"],
  [/\bosman\b/g, "usman"],
  [/\bomar\b/g, "umar"],
  [/\baisha\b/g, "ayesha"],
  [/\bkirana\b/g, "kiryana"],
  [/\bdudh\b/g, "doodh"],
  [/\bwalaa?\b/g, "wala"],
];

export function normalizeNameForSearch(input: string): string {
  let out = input.trim().toLowerCase();
  out = out.replace(URDU_HONORIFIC_REGEX, " ");
  for (const [urdu, roman] of Object.entries(URDU_TO_ROMAN_NAMES)) {
    if (out.includes(urdu)) {
      out = out.split(urdu).join(` ${roman} `);
    }
  }
  out = out.replace(HONORIFIC_REGEX, " ");
  for (const [pattern, replacement] of ROMAN_SPELLING_EQUIV) {
    out = out.replace(pattern, replacement);
  }
  out = out.replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
  return out;
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const dp = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = 0; i <= a.length; i++) dp[i][0] = i;
  for (let j = 0; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[a.length][b.length];
}

export interface FuzzyMatchResult {
  customer: Customer;
  score: number; // higher is better (100 = exact normalized match)
}

export function fuzzyMatchCustomers(query: string, customers: Customer[]): FuzzyMatchResult[] {
  const normQuery = normalizeNameForSearch(query);
  if (!normQuery) return [];
  const queryTokens = normQuery.split(" ").filter(Boolean);

  const scored: FuzzyMatchResult[] = [];

  for (const customer of customers) {
    const candidates = [customer.name, ...(customer.aliases ?? [])]
      .map(normalizeNameForSearch)
      .filter(Boolean);

    let bestScore = 0;

    for (const cand of candidates) {
      if (cand === normQuery) {
        bestScore = Math.max(bestScore, 100);
        continue;
      }
      const candTokens = cand.split(" ").filter(Boolean);

      // All query tokens appear as exact tokens or prefixes in candidate
      const allTokensMatched = queryTokens.every((qt) =>
        candTokens.some((ct) => ct === qt || (qt.length >= 3 && ct.startsWith(qt)))
      );
      if (allTokensMatched) {
        const specificityBonus = Math.round((queryTokens.length / Math.max(1, candTokens.length)) * 12);
        bestScore = Math.max(bestScore, 82 + specificityBonus);
        continue;
      }

      if (cand.includes(normQuery) || normQuery.includes(cand)) {
        bestScore = Math.max(bestScore, 76);
        continue;
      }

      // Fuzzy token edit distance (tolerates 1 typo for >= 4 char tokens, 2 for >= 7)
      let matchedTokens = 0;
      for (const qt of queryTokens) {
        const maxDist = qt.length >= 7 ? 2 : qt.length >= 4 ? 1 : 0;
        const hit = candTokens.some((ct) => levenshtein(qt, ct) <= maxDist);
        if (hit) matchedTokens++;
      }
      if (matchedTokens === queryTokens.length && matchedTokens > 0) {
        bestScore = Math.max(bestScore, 70);
      } else if (matchedTokens > 0 && queryTokens.length > 1) {
        bestScore = Math.max(bestScore, 45 + matchedTokens * 10);
      }
    }

    if (bestScore >= 65) {
      scored.push({ customer, score: bestScore });
    }
  }

  scored.sort((a, b) => b.score - a.score || b.customer.balance - a.customer.balance);
  return scored;
}

export function buildReminderMessages(
  customerName: string,
  balance: number,
  shopName: string,
  tone: ReminderTone
): { messageUrdu: string; messageRoman: string } {
  const formatted = `Rs ${Math.max(0, Math.round(balance)).toLocaleString("en-PK")}`;
  const cleanShop = shopName.trim() || "Hamari Dukaan";
  const firstName = customerName.trim();

  if (tone === "firm") {
    return {
      messageUrdu: `السلام علیکم ${firstName}، ${cleanShop} پر آپ کے ${formatted} کافی دن سے باقی ہیں۔ برائے مہربانی آج یا کل تک حساب کلیئر کروا دیں۔ شکریہ۔`,
      messageRoman: `Assalam-o-Alaikum ${firstName}, ${cleanShop} par aap ke ${formatted} kaafi din se baqi hain. Baraye meherbani aaj ya kal tak hisaab clear karwa dein. Shukriya.`,
    };
  }

  return {
    messageUrdu: `السلام علیکم ${firstName}، امید ہے آپ خیریت سے ہوں گے۔ ${cleanShop} پر آپ کے ${formatted} باقی ہیں۔ جب سہولت ہو جمع کروا دیں۔ شکریہ!`,
    messageRoman: `Assalam-o-Alaikum ${firstName}, umeed hai aap khairiyat se honge. ${cleanShop} par aap ke ${formatted} baqi hain. Jab sahulat ho jama karwa dein. Shukriya!`,
  };
}
