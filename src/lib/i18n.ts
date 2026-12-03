import type { ScriptLanguage } from "./types";

export interface UiCopy {
  appName: string;
  defaultShopName: string;
  tagline: string;
  signInGoogle: string;
  signingIn: string;
  signOut: string;
  kulBaqi: string;
  aajVasooli: string;
  gahakBaqi: (n: number) => string;
  sunen: string;
  dubaraSunen: string;
  stopAudio: string;
  sortHighest: string;
  sortOldest: string;
  sortAll: string;
  searchPlaceholder: string;
  cleared: string;
  whatsappReminder: string;
  hisaabDekhein: string;
  call: string;
  loadDemoDukaan: string;
  loadingDemo: string;
  emptyTitle: string;
  emptyHint: string;
  micHint: string;
  listening: string;
  thinking: string;
  speaking: string;
  tapToStop: string;
  cancel: string;
  undo: string;
  theekHai: string;
  aurBolen: string;
  keyboardPlaceholder: string;
  send: string;
  hisaabHistory: string;
  reminderPreview: string;
  tonePolite: string;
  toneFirm: string;
  sendOnWhatsapp: string;
  noTransactions: string;
  cancelled: string;
  photoImportTitle: string;
  photoPickPrompt: string;
  photoScanning: string;
  photoParsed: string;
  photoHint: string;
  udhaar: string;
  wapas: string;
  netChange: string;
  saveAll: (n: number) => string;
  saving: string;
  retake: string;
  actionsRecorded: (n: number) => string;
  phoneMissingHint: string;
  savePhone: string;
  addPhonePlaceholder: string;
  idleIslandTitle: string;
  rateLimited: (seconds: number) => string;
}

export const COPY: Record<ScriptLanguage, UiCopy> = {
  roman: {
    appName: "Munshi",
    defaultShopName: "Bismillah Kiryana",
    tagline: "Bol kar udhaar likhein — haath se likhne ki zaroorat nahi",
    signInGoogle: "Google se Sign In karein",
    signingIn: "Sign in ho raha hai...",
    signOut: "Sign Out",
    kulBaqi: "Kul Baqi",
    aajVasooli: "Aaj Vasooli",
    gahakBaqi: (n) => (n === 1 ? "1 gahak baqi" : `${n} gahak baqi`),
    sunen: "Sunen",
    dubaraSunen: "Dubara Sunen",
    stopAudio: "Rokein",
    sortHighest: "Zyada Baqi",
    sortOldest: "Purana",
    sortAll: "Sab",
    searchPlaceholder: "Gahak dhoondein...",
    cleared: "Cleared",
    whatsappReminder: "WhatsApp Reminder",
    hisaabDekhein: "Hisaab Dekhein",
    call: "Call",
    loadDemoDukaan: "Demo Dukaan Load Karein",
    loadingDemo: "Demo data ban raha hai...",
    emptyTitle: "Khata abhi khali hai",
    emptyHint: 'Neeche Orb dabayein aur bolein: "Ahmed ne 500 ka doodh udhaar liya"',
    micHint: "Bolne ke liye dabayen · Tap ya Hold",
    listening: "Sun raha hoon...",
    thinking: "Munshi hisaab likh raha hai...",
    speaking: "Munshi bol raha hai...",
    tapToStop: "Bhejne ke liye tap karein",
    cancel: "Cancel",
    undo: "Undo / Wapas",
    theekHai: "Theek Hai",
    aurBolen: "Aur bolen",
    keyboardPlaceholder: 'Misal: "Ali ne 300 wapas diye aur 200 ka aata liya"',
    send: "Bhejein",
    hisaabHistory: "Hisaab History",
    reminderPreview: "Reminder Preview",
    tonePolite: "Naram",
    toneFirm: "Sakht",
    sendOnWhatsapp: "WhatsApp par Bhejein",
    noTransactions: "Abhi koi entry nahi hai",
    cancelled: "Cancelled",
    photoImportTitle: "Register Photo Import",
    photoPickPrompt: "Purane register ki photo kheenchein ya gallery se chunein",
    photoScanning: "Munshi register parh raha hai...",
    photoParsed: "Munshi ne parh liya",
    photoHint: "Save karne se pehle naam, raqam ya Udhaar/Wapas theek kar lein.",
    udhaar: "Udhaar",
    wapas: "Wapas",
    netChange: "Net Khata Change",
    saveAll: (n) => `Sab Save Karo (${n})`,
    saving: "Save ho raha hai...",
    retake: "Dobara Photo",
    actionsRecorded: (n) => `${n} ${n === 1 ? "Action" : "Actions"} Saved`,
    phoneMissingHint: "Phone number add karein ya seedha WhatsApp kholein",
    savePhone: "Save",
    addPhonePlaceholder: "+92 300 1234567",
    idleIslandTitle: "Munshi tayar hai · Bol kar likhein",
    rateLimited: (s) => `Thori dair ruk kar dobara koshish karein (${s}s).`,
  },
  urdu: {
    appName: "منشی",
    defaultShopName: "بسم اللہ کریانہ",
    tagline: "بول کر ادھار لکھیں — ہاتھ سے لکھنے کی ضرورت نہیں",
    signInGoogle: "گوگل سے سائن ان کریں",
    signingIn: "سائن ان ہو رہا ہے...",
    signOut: "سائن آؤٹ",
    kulBaqi: "کل باقی",
    aajVasooli: "آج وصولی",
    gahakBaqi: (n) => `${n} گاہکوں سے لینے ہیں`,
    sunen: "سنیں",
    dubaraSunen: "دوبارہ سنیں",
    stopAudio: "روکیں",
    sortHighest: "زیادہ باقی",
    sortOldest: "پرانا",
    sortAll: "سب",
    searchPlaceholder: "گاہک تلاش کریں...",
    cleared: "کلیئر",
    whatsappReminder: "واٹس ایپ ریمائنڈر",
    hisaabDekhein: "حساب دیکھیں",
    call: "کال",
    loadDemoDukaan: "ڈیمو دکان لوڈ کریں",
    loadingDemo: "ڈیمو ڈیٹا بن رہا ہے...",
    emptyTitle: "کھاتہ ابھی خالی ہے",
    emptyHint: 'نیچے آرب دبائیں اور بولیں: "احمد نے 500 کا دودھ ادھار لیا"',
    micHint: "بولنے کے لیے دبائیں · ٹیپ یا ہولڈ",
    listening: "سن رہا ہوں...",
    thinking: "منشی حساب لکھ رہا ہے...",
    speaking: "منشی بول رہا ہے...",
    tapToStop: "بھیجنے کے لیے ٹیپ کریں",
    cancel: "منسوخ",
    undo: "واپس کریں",
    theekHai: "ٹھیک ہے",
    aurBolen: "مزید بولیں",
    keyboardPlaceholder: 'مثال: "علی نے 300 واپس دیے اور 200 کا آٹا لیا"',
    send: "بھیجیں",
    hisaabHistory: "حساب کی تفصیل",
    reminderPreview: "ریمائنڈر میسج",
    tonePolite: "نرم",
    toneFirm: "سخت",
    sendOnWhatsapp: "واٹس ایپ پر بھیجیں",
    noTransactions: "ابھی کوئی اندراج نہیں ہے",
    cancelled: "منسوخ شدہ",
    photoImportTitle: "رجسٹر فوٹو امپورٹ",
    photoPickPrompt: "پرانے رجسٹر کی تصویر کھینچیں یا گیلری سے منتخب کریں",
    photoScanning: "منشی رجسٹر پڑھ رہا ہے...",
    photoParsed: "منشی نے پڑھ لیا",
    photoHint: "محفوظ کرنے سے پہلے نام، رقم یا ادھار/واپس درست کر لیں۔",
    udhaar: "ادھار",
    wapas: "واپس",
    netChange: "کل تبدیلی",
    saveAll: (n) => `سب محفوظ کریں (${n})`,
    saving: "محفوظ ہو رہا ہے...",
    retake: "دوبارہ تصویر",
    actionsRecorded: (n) => `${n} اندراج محفوظ ہو گئے`,
    phoneMissingHint: "فون نمبر شامل کریں یا سیدھا واٹس ایپ کھولیں",
    savePhone: "محفوظ",
    addPhonePlaceholder: "+92 300 1234567",
    idleIslandTitle: "منشی تیار ہے · بول کر لکھیں",
    rateLimited: (s) => `تھوڑی دیر رک کر دوبارہ کوشش کریں (${s} سیکنڈ)۔`,
  },
};
