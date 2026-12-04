import assert from "node:assert/strict";
import { afterEach, describe, it, mock } from "bun:test";
import * as React from "react";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";

// Mock next/navigation and AuthProvider cleanly for isolated component testing
let mockPathname = "/admin";
let mockUser: { uid: string; email?: string } | null = {
  uid: "shop-a",
  email: "aunmohammad254@gmail.com",
};
let mockFetchImpl: (url: string, init?: RequestInit) => Promise<Response> = async () =>
  new Response(JSON.stringify({}), { status: 200 });

mock.module("next/navigation", () => ({
  usePathname: () => mockPathname,
  useRouter: () => ({ push: () => {}, back: () => {} }),
}));

const stableAuthedFetch = (input: string, init?: RequestInit) => mockFetchImpl(input, init);
const stableNoop = async () => {};

mock.module("@/components/providers/auth-provider", () => ({
  useAuth: () => ({
    user: mockUser,
    loading: false,
    authError: null,
    signInWithGoogle: stableNoop,
    signOut: stableNoop,
    authedFetch: stableAuthedFetch,
  }),
  AuthProvider: ({ children }: { children: React.ReactNode }) => children,
}));

const { AppPreferencesProvider, useAppPreferences, useSpeech } = await import(
  "../providers/app-preferences-provider.tsx"
);
const { BrandMark } = await import("../ui/brand-mark.tsx");
const { VoiceOrb } = await import("../ui/voice-orb.tsx");
const { MorphingDynamicIsland } = await import("../ui/morphing-dynamic-island.tsx");
const { NumberTicker } = await import("../ui/number-ticker.tsx");
const { SignInScreen } = await import("../khata/sign-in-screen.tsx");
const { KeyboardDrawer } = await import("../khata/keyboard-drawer.tsx");
const { VoiceStageOverlay } = await import("../khata/voice-stage-overlay.tsx");
const { PhotoImportModal } = await import("../khata/photo-import-modal.tsx");
const { CustomerDetailView } = await import("../khata/customer-detail-view.tsx");
const { HomeDashboard } = await import("../khata/home-dashboard.tsx");
const { AdminOverviewView } = await import("../admin/admin-overview-view.tsx");
const { AdminShopsView } = await import("../admin/admin-shops-view.tsx");
const { AdminAuditView } = await import("../admin/admin-audit-view.tsx");
const { default: PrivacyPolicyPage } = await import("../../app/privacy/page.tsx");

function wrap(ui: React.ReactElement) {
  return render(<AppPreferencesProvider>{ui}</AppPreferencesProvider>);
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  document.documentElement.dir = "ltr";
  document.documentElement.classList.add("dark");
  mockUser = { uid: "shop-a", email: "aunmohammad254@gmail.com" };
  mockPathname = "/admin";
});

describe("21st.dev UI Primitives", () => {
  it("VoiceOrb supports tap, keyboard activation, and renders waveform bars in stage mode", () => {
    let tapped = 0;
    const levelRef = { current: 0.6 };
    const { getByRole, rerender } = wrap(
      <VoiceOrb
        mode="listening"
        variant="stage"
        audioLevelRef={levelRef}
        label="Sun raha hoon..."
        hint="Tap to stop"
        onTap={() => tapped++}
      />
    );
    const btn = getByRole("button");
    fireEvent.pointerDown(btn, { pointerId: 1 });
    fireEvent.pointerUp(btn, { pointerId: 1 });
    assert.equal(tapped, 1);

    fireEvent.keyDown(btn, { key: "Enter" });
    assert.equal(tapped, 2);

    rerender(
      <AppPreferencesProvider>
        <VoiceOrb mode="thinking" variant="dock" label="Thinking" onTap={() => tapped++} />
      </AppPreferencesProvider>
    );
    assert.ok(getByRole("status").textContent?.includes("Thinking"));
  });

  it("VoiceOrb schedules 0 rAF calls when idle or paused, and pauses on visibilitychange", () => {
    const origRaf = globalThis.requestAnimationFrame;
    const origCancel = globalThis.cancelAnimationFrame;
    let rafCalls = 0;
    let cancelCalls = 0;
    globalThis.requestAnimationFrame = (() => {
      rafCalls++;
      return rafCalls;
    }) as typeof requestAnimationFrame;
    globalThis.cancelAnimationFrame = (() => {
      cancelCalls++;
    }) as typeof cancelAnimationFrame;

    try {
      const { container, rerender, unmount } = wrap(
        <VoiceOrb mode="idle" variant="dock" />
      );
      assert.equal(rafCalls, 0);
      // Halo should use radial-gradient without GPU-expensive blur-2xl filter
      assert.equal(container.querySelector(".blur-2xl"), null);

      rerender(
        <AppPreferencesProvider>
          <VoiceOrb mode="listening" variant="dock" paused={true} />
        </AppPreferencesProvider>
      );
      assert.equal(rafCalls, 0);

      rerender(
        <AppPreferencesProvider>
          <VoiceOrb mode="listening" variant="stage" paused={false} />
        </AppPreferencesProvider>
      );
      assert.ok(rafCalls >= 1);

      const callsBeforeHidden = rafCalls;
      Object.defineProperty(document, "hidden", { configurable: true, value: true });
      document.dispatchEvent(new Event("visibilitychange"));
      assert.ok(cancelCalls >= 1);
      assert.equal(rafCalls, callsBeforeHidden);

      Object.defineProperty(document, "hidden", { configurable: true, value: false });
      document.dispatchEvent(new Event("visibilitychange"));
      assert.ok(rafCalls > callsBeforeHidden);

      unmount();
    } finally {
      Object.defineProperty(document, "hidden", { configurable: true, value: false });
      globalThis.requestAnimationFrame = origRaf;
      globalThis.cancelAnimationFrame = origCancel;
    }
  });

  it("AppPreferencesProvider isolates isSpeaking in SpeechContext without re-rendering preference consumers", () => {
    let prefRenders = 0;
    let speechRenders = 0;
    let triggerStart: (() => void) | undefined;
    let triggerEnd: (() => void) | undefined;

    Object.defineProperty(window, "speechSynthesis", {
      configurable: true,
      value: {
        cancel: () => {},
        getVoices: () => [{ lang: "ur-PK", name: "Urdu" }],
        speak: (u: { onstart?: () => void; onend?: () => void }) => {
          triggerStart = u.onstart;
          triggerEnd = u.onend;
        },
      },
    });

    function PrefConsumer() {
      prefRenders++;
      const { speakText, theme } = useAppPreferences();
      return (
        <button type="button" onClick={() => speakText("Salam")}>
          pref-{theme}
        </button>
      );
    }

    function SpeechConsumer() {
      speechRenders++;
      const { isSpeaking } = useSpeech();
      return <span>{isSpeaking ? "speaking-now" : "silent-now"}</span>;
    }

    const { getByText } = render(
      <AppPreferencesProvider>
        <PrefConsumer />
        <SpeechConsumer />
      </AppPreferencesProvider>
    );

    const prefBefore = prefRenders;
    const speechBefore = speechRenders;

    fireEvent.click(getByText("pref-dark"));
    React.act(() => {
      triggerStart?.();
    });
    assert.ok(getByText("speaking-now"));
    assert.equal(prefRenders, prefBefore);
    assert.ok(speechRenders > speechBefore);

    React.act(() => {
      triggerEnd?.();
    });
    assert.ok(getByText("silent-now"));
    assert.equal(prefRenders, prefBefore);
  });

  it("MorphingDynamicIsland renders idle, processing, complete, and expanded states with Undo", () => {
    let undone = 0;
    let toggled = 0;
    const { getAllByText, getByText, getByLabelText, rerender } = wrap(
      <MorphingDynamicIsland state="idle" title="Munshi tayar hai" />
    );
    assert.ok(getAllByText("Munshi tayar hai").length >= 1);

    rerender(
      <AppPreferencesProvider>
        <MorphingDynamicIsland state="processing" title="Processing" subtitle="Gemini" progress={40} />
      </AppPreferencesProvider>
    );
    assert.ok(getAllByText("Processing").length >= 1);

    rerender(
      <AppPreferencesProvider>
        <MorphingDynamicIsland
          state="complete"
          title="2 Actions Saved"
          subtitle="Ali"
          actionLabel="Undo"
          onAction={() => undone++}
          onToggleExpand={() => toggled++}
        />
      </AppPreferencesProvider>
    );
    fireEvent.click(getByText("Undo"));
    fireEvent.click(getByLabelText("Expand details"));
    assert.equal(undone, 1);
    assert.equal(toggled, 1);

    rerender(
      <AppPreferencesProvider>
        <MorphingDynamicIsland
          state="expanded"
          title="2 Actions Saved"
          expandedContent={<div>Expanded Action Chip</div>}
          onToggleExpand={() => toggled++}
        />
      </AppPreferencesProvider>
    );
    assert.ok(getByText("Expanded Action Chip"));
  });

  it("NumberTicker jumps on first 0 -> non-zero hydration and masks balance when privacy toggle is active", () => {
    const { getByText, rerender } = wrap(<NumberTicker value={0} masked={false} />);
    assert.ok(getByText("Rs 0"));
    rerender(
      <AppPreferencesProvider>
        <NumberTicker value={45200} masked={false} />
      </AppPreferencesProvider>
    );
    assert.ok(getByText("Rs 45,200"));
    rerender(
      <AppPreferencesProvider>
        <NumberTicker value={45200} masked={true} />
      </AppPreferencesProvider>
    );
    assert.ok(getByText("Rs •••••"));
  });

  it("BrandMark switches optical path at <= 24px and exposes accessible role when titled", () => {
    const { container, getByRole, rerender } = wrap(<BrandMark size={20} />);
    const smallPath = container.querySelector("path")?.getAttribute("d") ?? "";
    assert.ok(smallPath.includes("A 106 106"));
    assert.equal(container.querySelector("svg")?.getAttribute("aria-hidden"), "true");

    rerender(
      <AppPreferencesProvider>
        <BrandMark size={48} title="Khata Agent logo" />
      </AppPreferencesProvider>
    );
    const img = getByRole("img", { name: "Khata Agent logo" });
    assert.ok(img.querySelector("path")?.getAttribute("d")?.includes("A 102 102"));
  });
});

describe("Khata Feature Screens & Accessibility", () => {
  it("SignInScreen toggles Roman/Urdu RTL, Dark/Light theme, and links to Privacy Policy", () => {
    const { getByText, getByLabelText, getByRole } = wrap(<SignInScreen />);
    const privacyLink = getByRole("link", { name: "Privacy Policy" });
    assert.equal(privacyLink.getAttribute("href"), "/privacy");
    fireEvent.click(getByText("اردو"));
    assert.equal(document.documentElement.dir, "rtl");
    fireEvent.click(getByLabelText("Toggle theme"));
    assert.equal(document.documentElement.classList.contains("dark"), false);
  });

  it("PrivacyPolicyPage renders Google data disclosure, back link, and contact email", () => {
    const { getByRole, getByText } = render(<PrivacyPolicyPage />);
    assert.ok(getByRole("heading", { name: "Privacy Policy" }));
    assert.equal(getByRole("link", { name: /Back to Khata Agent/i }).getAttribute("href"), "/");
    assert.ok(getByText(/Google Account Information/i));
    assert.equal(
      getByRole("link", { name: "aunmohammad254@gmail.com" }).getAttribute("href"),
      "mailto:aunmohammad254@gmail.com"
    );
  });

  it("KeyboardDrawer submits quick example and typed text", () => {
    const sent: string[] = [];
    const { getByText, getByPlaceholderText, getByLabelText } = wrap(
      <KeyboardDrawer open={true} busy={false} onClose={() => {}} onSubmit={(t) => sent.push(t)} />
    );
    fireEvent.click(getByText("Ahmed ne 500 ka doodh udhaar liya"));
    assert.equal(sent[0], "Ahmed ne 500 ka doodh udhaar liya");

    const input = getByPlaceholderText(/Misal:/);
    fireEvent.change(input, { target: { value: "Ali 200 aata" } });
    fireEvent.click(getByLabelText("Bhejein"));
    assert.equal(sent[1], "Ali 200 aata");
  });

  it("VoiceStageOverlay displays disambiguation cards, reminder card, action chips, and Undo", () => {
    const followUps: string[] = [];
    let undoCount = 0;
    const { getByText, getAllByText } = wrap(
      <VoiceStageOverlay
        open={true}
        orbMode="speaking"
        audioLevelRef={{ current: 0.4 }}
        recordingSeconds={3}
        error={null}
        response={{
          sessionId: "s1",
          transcript: "Ahmed ne 500 ka doodh liya",
          reply: "Do Ahmed hain. Kaun se?",
          actions: [{ tool: "add_credit", summary: "+Rs 500 Ahmed", type: "credit", amount: 500 }],
          disambiguation: [
            {
              customerId: "c1",
              name: "Ahmed Doodh Wala",
              balance: 1700,
              lastItem: "Doodh",
              promptReply: "Haan, Ahmed Doodh Wala",
            },
          ],
          createCustomerSuggestion: { name: "Nadeem", promptReply: "Haan Nadeem add karo" },
          reminder: {
            customerId: "c1",
            customerName: "Ahmed Doodh Wala",
            messageUrdu: "السلام علیکم احمد بھائی",
            messageRoman: "Assalam-o-Alaikum Ahmed bhai",
            waLink: "https://wa.me/923001234567?text=hi",
            tone: "polite",
          },
        }}
        onClose={() => {}}
        onStopAndSend={() => {}}
        onCancelRecording={() => {}}
        onStartNewRecording={() => {}}
        onQuickFollowUp={(t) => followUps.push(t)}
        onUndo={() => undoCount++}
      />
    );
    fireEvent.click(getByText("Ahmed Doodh Wala"));
    fireEvent.click(getByText("+ Nadeem"));
    fireEvent.click(getAllByText("Undo / Wapas")[0]);
    assert.equal(followUps[0], "Haan, Ahmed Doodh Wala");
    assert.equal(followUps[1], "Haan Nadeem add karo");
    assert.equal(undoCount, 1);
  });

  it("HomeDashboard renders Demo Dukaan empty state, seeds customers, expands card & masks totals", async () => {
    mockFetchImpl = async (url: string) => {
      if (url === "/api/customers") {
        return new Response(
          JSON.stringify({
            shopName: "Bismillah Kiryana",
            totalBaqi: 0,
            todayVasooli: 0,
            todayCredit: 0,
            owedCount: 0,
            customers: [],
          }),
          { status: 200 }
        );
      }
      if (url === "/api/demo/seed") {
        return new Response(
          JSON.stringify({
            seeded: true,
            shopName: "Bismillah Kiryana",
            totalBaqi: 5000,
            todayVasooli: 1800,
            todayCredit: 500,
            owedCount: 1,
            customers: [
              {
                id: "c1",
                name: "Ahmed Doodh Wala",
                aliases: ["ahmed"],
                phone: "+923001234567",
                balance: 1700,
                lastActivityAt: new Date().toISOString(),
                lastItem: "Doodh 2kg",
                createdAt: new Date().toISOString(),
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    };

    const { getByText, getByLabelText } = wrap(<HomeDashboard />);
    await waitFor(() => assert.ok(getByText("Demo Dukaan Load Karein")));

    fireEvent.click(getByText("Demo Dukaan Load Karein"));
    await waitFor(() => assert.ok(getByText("Ahmed Doodh Wala")));

    // Privacy eye toggle
    fireEvent.click(getByLabelText("Toggle balance privacy"));
    assert.ok(getByText("Rs •••••"));
  });

  it("CustomerDetailView toggles Naram/Sakht reminder tone with 0 extra fetches and renders undone audit row", async () => {
    let detailFetches = 0;
    mockFetchImpl = async () => {
      detailFetches++;
      return new Response(
        JSON.stringify({
          customer: {
            id: "c1",
            name: "Ahmed Doodh Wala",
            aliases: ["ahmed"],
            phone: "+923001234567",
            balance: 1700,
            lastActivityAt: new Date().toISOString(),
            createdAt: new Date().toISOString(),
          },
          transactions: [
            {
              id: "t1",
              customerId: "c1",
              type: "credit",
              amount: 500,
              item: "Doodh 2kg",
              source: "voice",
              rawInput: "doodh",
              createdAt: new Date().toISOString(),
              undone: false,
            },
            {
              id: "t2",
              customerId: "c1",
              type: "credit",
              amount: 250,
              item: "Chai patti",
              source: "text",
              rawInput: "chai",
              createdAt: new Date().toISOString(),
              undone: true,
            },
          ],
        }),
        { status: 200 }
      );
    };

    const { getByText } = wrap(<CustomerDetailView customerId="c1" />);
    await waitFor(() => assert.ok(getByText("Ahmed Doodh Wala")));
    assert.ok(getByText("Cancelled"));
    assert.equal(detailFetches, 1);

    fireEvent.click(getByText("Sakht"));
    await waitFor(() => assert.ok(getByText(/clear karwa dein/i)));
    assert.equal(detailFetches, 1);
  });

  it("PhotoImportModal uploads image, edits rows, adds/deletes rows, and saves all entries", async () => {
    const importedCalls: number[] = [];
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = () => "blob:fake-preview";
    URL.revokeObjectURL = () => {};

    mockFetchImpl = async (url: string) => {
      if (url === "/api/agent") {
        return new Response(
          JSON.stringify({
            sessionId: "s1",
            reply: "Register se 2 entries parh li hain.",
            actions: [],
            extractedRows: [
              { id: "r1", customerName: "Ahmed Bhai", type: "credit", amount: 500, item: "Doodh" },
              { id: "r2", customerName: "Ali", type: "payment", amount: 300, item: "Wapas" },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({
          importedCount: 2,
          shopName: "Bismillah Kiryana",
          totalBaqi: 1900,
          todayVasooli: 300,
          todayCredit: 500,
          owedCount: 1,
          customers: [],
        }),
        { status: 200 }
      );
    };

    try {
      const { container, getByText, getAllByText, getAllByLabelText } = wrap(
        <PhotoImportModal
          open={true}
          onClose={() => {}}
          onImported={(_s, count) => importedCalls.push(count)}
        />
      );
      assert.ok(getByText(/Purane register ki photo/i));

      const input = container.querySelector('input[type="file"]') as HTMLInputElement;
      const file = new File([new Uint8Array([1, 2, 3])], "khata.jpg", { type: "image/jpeg" });
      fireEvent.change(input, { target: { files: [file] } });

      await waitFor(() => assert.ok(getByText("Sab Save Karo (2)")));

      // Edit toggle, add row, remove extra row, save all
      fireEvent.click(getAllByText("Wapas")[0]);
      fireEvent.click(getByText("Add Row"));
      const removeBtns = getAllByLabelText("Remove row");
      fireEvent.click(removeBtns[removeBtns.length - 1]);
      fireEvent.click(getByText("Sab Save Karo (2)"));

      await waitFor(() => assert.equal(importedCalls[0], 2));
    } finally {
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
    }
  });

  it("HomeDashboard supports sort tabs, search, card expand, keyboard command, and TTS Sunen", async () => {
    const spoken: string[] = [];
    Object.defineProperty(window, "speechSynthesis", {
      configurable: true,
      value: {
        cancel: () => {},
        getVoices: () => [{ lang: "ur-PK", name: "Urdu" }],
        speak: (u: { text: string; onstart?: () => void; onend?: () => void }) => {
          spoken.push(u.text);
          u.onstart?.();
          u.onend?.();
        },
      },
    });

    mockFetchImpl = async (url: string) => {
      if (url === "/api/customers") {
        return new Response(
          JSON.stringify({
            shopName: "Bismillah Kiryana",
            totalBaqi: 4900,
            todayVasooli: 1800,
            todayCredit: 500,
            owedCount: 2,
            customers: [
              {
                id: "c1",
                name: "Ahmed Doodh Wala",
                aliases: ["ahmed"],
                phone: "+923001234567",
                balance: 1700,
                lastActivityAt: new Date(Date.now() - 3600_000).toISOString(),
                lastItem: "Doodh 2kg",
                createdAt: new Date().toISOString(),
              },
              {
                id: "c2",
                name: "Ali Kiryana",
                aliases: ["ali"],
                balance: 3200,
                lastActivityAt: new Date(Date.now() - 7200_000).toISOString(),
                lastItem: "Aata 5kg",
                createdAt: new Date().toISOString(),
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url === "/api/agent") {
        return new Response(
          JSON.stringify({
            sessionId: "s1",
            transcript: "Ali ne 300 wapas diye",
            reply: "Ali bhai ke 300 wapas likh diye.",
            actions: [{ tool: "record_payment", summary: "-Rs 300 Ali", type: "payment", amount: 300 }],
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    };

    const { getByText, findByText, getByPlaceholderText, getByLabelText } = wrap(<HomeDashboard />);
    await waitFor(() => assert.ok(getByText("Ahmed Doodh Wala")));

    fireEvent.click(getByText("Purana"));
    fireEvent.click(getByText("Sab"));
    fireEvent.change(getByPlaceholderText("Gahak dhoondein..."), { target: { value: "Ahmed" } });
    fireEvent.click(getByText("Ahmed Doodh Wala"));
    assert.ok(getByText("Hisaab Dekhein"));

    fireEvent.click(getByText("Sunen"));
    assert.ok(spoken.length >= 1);

    // Keyboard drawer -> send command -> VoiceStageOverlay opens with reply
    fireEvent.click(getByLabelText("Type command"));
    fireEvent.click(await findByText("Ali ne 300 wapas diye aur 200 ka aata le gaya"));
    await waitFor(() => assert.ok(getByText("Ali bhai ke 300 wapas likh diye.")));
  });

  it("HomeDashboard displays localized 429 rate-limit message and prevents duplicate bursts during cooldown", async () => {
    let agentCalls = 0;
    mockFetchImpl = async (url: string) => {
      if (url === "/api/customers") {
        return new Response(
          JSON.stringify({
            shopName: "Bismillah Kiryana",
            totalBaqi: 0,
            todayVasooli: 0,
            todayCredit: 0,
            owedCount: 0,
            customers: [],
          }),
          { status: 200 }
        );
      }
      if (url === "/api/agent") {
        agentCalls++;
        return new Response(
          JSON.stringify({
            error: "Bohat zyada requests aa gayi hain. Baraye meherbani 20 second baad dobara koshish karein.",
            code: "RATE_LIMITED",
            retryAfterSec: 20,
          }),
          { status: 429, headers: { "Retry-After": "20" } }
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    };

    const { getByText, findByText, getByLabelText } = wrap(<HomeDashboard />);
    await waitFor(() => assert.ok(getByText("Khata abhi khali hai")));

    fireEvent.click(getByLabelText("Type command"));
    fireEvent.click(await findByText("Ali ne 300 wapas diye aur 200 ka aata le gaya"));
    await waitFor(() => assert.ok(getByText(/Bohat zyada requests/i)));
    assert.equal(agentCalls, 1);

    // Sending again immediately hits client cooldown instead of another network call
    fireEvent.click(getByLabelText("Type command"));
    fireEvent.click(await findByText("Ali ne 300 wapas diye aur 200 ka aata le gaya"));
    await waitFor(() => assert.ok(getByText(/Thori dair ruk kar/i)));
    assert.equal(agentCalls, 1);
  });

  it("HomeDashboard merges affectedCustomers + summaryDelta without refetching /api/customers and routes Undo to POST /api/transactions/undo", async () => {
    let customerFetches = 0;
    let agentCalls = 0;
    let undoCalls = 0;
    const nowIso = new Date().toISOString();

    mockFetchImpl = async (url: string, init?: RequestInit) => {
      if (url === "/api/customers") {
        customerFetches++;
        return new Response(
          JSON.stringify({
            shopName: "Bismillah Kiryana",
            totalBaqi: 1700,
            todayVasooli: 200,
            todayCredit: 500,
            owedCount: 1,
            customers: [
              {
                id: "c1",
                name: "Ahmed Doodh Wala",
                aliases: ["ahmed"],
                phone: "+923001234567",
                balance: 1700,
                lastActivityAt: nowIso,
                lastItem: "Doodh 2kg",
                createdAt: nowIso,
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url === "/api/agent") {
        agentCalls++;
        return new Response(
          JSON.stringify({
            sessionId: "s1",
            transcript: "Ahmed ne 500 ka doodh udhaar liya",
            reply: "Ahmed Doodh Wala ke 500 udhaar likh diye.",
            actions: [
              {
                tool: "add_credit",
                summary: "+Rs 500 Ahmed Doodh Wala",
                customerId: "c1",
                customerName: "Ahmed Doodh Wala",
                type: "credit",
                amount: 500,
              },
            ],
            affectedCustomers: [
              {
                id: "c1",
                name: "Ahmed Doodh Wala",
                aliases: ["ahmed"],
                phone: "+923001234567",
                balance: 2200,
                lastActivityAt: nowIso,
                lastItem: "Doodh",
                createdAt: nowIso,
              },
            ],
            summaryDelta: {
              balanceDelta: 500,
              todayVasooliDelta: 0,
              todayCreditDelta: 500,
            },
          }),
          { status: 200 }
        );
      }
      if (url === "/api/transactions/undo" && init?.method === "POST") {
        undoCalls++;
        return new Response(
          JSON.stringify({
            ok: true,
            undone: true,
            action: {
              tool: "undo_last",
              summary: "Undo +Rs 500 Ahmed Doodh Wala",
              customerId: "c1",
              customerName: "Ahmed Doodh Wala",
              type: "credit",
              amount: 500,
            },
            customer: {
              id: "c1",
              name: "Ahmed Doodh Wala",
              aliases: ["ahmed"],
              phone: "+923001234567",
              balance: 1700,
              lastActivityAt: nowIso,
              lastItem: "Doodh 2kg",
              createdAt: nowIso,
            },
            summaryDelta: {
              balanceDelta: -500,
              todayVasooliDelta: 0,
              todayCreditDelta: -500,
            },
            reply: "Aakhri entry wapas kar di gayi.",
            replyUrdu: "آخری اندراج واپس کر دیا گیا۔",
            replyRoman: "Aakhri entry wapas kar di gayi.",
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    };

    const { getByText, findByText, getAllByText, getByLabelText } = wrap(<HomeDashboard />);
    await waitFor(() => assert.ok(getByText("Ahmed Doodh Wala")));
    assert.equal(customerFetches, 1);

    // Send agent command returning affectedCustomers + summaryDelta
    fireEvent.click(getByLabelText("Type command"));
    fireEvent.click(await findByText("Ahmed ne 500 ka doodh udhaar liya"));
    await waitFor(() => assert.ok(getByText("Ahmed Doodh Wala ke 500 udhaar likh diye.")));
    await waitFor(() => assert.ok(getAllByText("Rs 2,200").length >= 1));
    assert.equal(agentCalls, 1);
    assert.equal(customerFetches, 1); // Zero extra /api/customers refetch!

    // Click Undo -> routes directly to POST /api/transactions/undo (0 extra /api/agent calls)
    fireEvent.click(getAllByText("Undo / Wapas")[0]);
    await waitFor(() => assert.ok(getAllByText("Aakhri entry wapas kar di gayi.").length >= 1));
    await waitFor(() => assert.ok(getAllByText("Rs 1,700").length >= 1));
    assert.equal(undoCalls, 1);
    assert.equal(agentCalls, 1);
    assert.equal(customerFetches, 1);
  });

  it("HomeDashboard hydrates instantly from localStorage SWR cache while revalidating in background", async () => {
    const nowIso = new Date().toISOString();
    localStorage.setItem(
      "khata-summary-v1:shop-a",
      JSON.stringify({
        shopName: "Cached Kiryana",
        totalBaqi: 1200,
        todayVasooli: 100,
        todayCredit: 200,
        owedCount: 1,
        customers: [
          {
            id: "c-cached",
            name: "Cached Bilal",
            aliases: ["bilal"],
            balance: 1200,
            lastActivityAt: nowIso,
            lastItem: "Chai",
            createdAt: nowIso,
          },
        ],
      })
    );

    let resolveFetch!: (res: Response) => void;
    mockFetchImpl = () =>
      new Promise<Response>((resolve) => {
        resolveFetch = resolve;
      });

    const { getByText } = wrap(<HomeDashboard />);
    // Immediately hydrated from localStorage before /api/customers resolves
    assert.ok(getByText("Cached Bilal"));

    // Resolve background revalidation with fresh data
    resolveFetch(
      new Response(
        JSON.stringify({
          shopName: "Fresh Kiryana",
          totalBaqi: 2400,
          todayVasooli: 300,
          todayCredit: 400,
          owedCount: 1,
          customers: [
            {
              id: "c-fresh",
              name: "Fresh Usman",
              aliases: ["usman"],
              balance: 2400,
              lastActivityAt: nowIso,
              lastItem: "Aata",
              createdAt: nowIso,
            },
          ],
        }),
        { status: 200 }
      )
    );

    await waitFor(() => assert.ok(getByText("Fresh Usman")));
    assert.ok(localStorage.getItem("khata-summary-v1:shop-a")?.includes("Fresh Usman"));
  });

  it("AppPreferencesProvider selects script-appropriate TTS voice for Urdu vs Roman Urdu", () => {
    const spokenLangs: string[] = [];
    Object.defineProperty(window, "speechSynthesis", {
      configurable: true,
      value: {
        cancel: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        getVoices: () => [
          { lang: "ur-PK", name: "Urdu PK" },
          { lang: "en-PK", name: "English PK" },
        ],
        speak: (u: { lang: string }) => {
          spokenLangs.push(u.lang);
        },
      },
    });

    function Trigger() {
      const { speakText } = useAppPreferences();
      return (
        <>
          <button type="button" onClick={() => speakText("Ahmed ke 500 udhaar likh diye")}>
            speak-roman
          </button>
          <button type="button" onClick={() => speakText("احمد کے 500 ادھار لکھ دیے")}>
            speak-urdu
          </button>
        </>
      );
    }

    const { getByText } = render(
      <AppPreferencesProvider>
        <Trigger />
      </AppPreferencesProvider>
    );

    fireEvent.click(getByText("speak-roman"));
    fireEvent.click(getByText("speak-urdu"));
    assert.deepEqual(spokenLangs, ["en-PK", "ur-PK"]);
  });

  it("CustomerDetailView supports inline phone save when phone is missing and 404 fallback", async () => {
    mockFetchImpl = async (_url: string, init?: RequestInit) => {
      if (init?.method === "PATCH") {
        return new Response(
          JSON.stringify({
            customer: {
              id: "c9",
              name: "Bilal Tailor",
              aliases: ["bilal"],
              phone: "+923007778888",
              balance: 600,
              lastActivityAt: new Date().toISOString(),
              createdAt: new Date().toISOString(),
            },
          }),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({
          customer: {
            id: "c9",
            name: "Bilal Tailor",
            aliases: ["bilal"],
            balance: 600,
            lastActivityAt: new Date().toISOString(),
            createdAt: new Date().toISOString(),
          },
          transactions: [],
        }),
        { status: 200 }
      );
    };

    const { getByPlaceholderText, getByText, unmount } = wrap(<CustomerDetailView customerId="c9" />);
    await waitFor(() => assert.ok(getByText("Abhi koi entry nahi hai")));
    const phoneField = getByPlaceholderText("+92 300 1234567");
    fireEvent.change(phoneField, { target: { value: "03007778888" } });
    fireEvent.submit(phoneField.closest("form")!);
    await waitFor(() => assert.ok(getByText("+923007778888")));
    unmount();

    mockFetchImpl = async () => new Response(JSON.stringify({ error: "Customer not found" }), { status: 404 });
    const missing = wrap(<CustomerDetailView customerId="bad-id" />);
    await waitFor(() => assert.ok(missing.getByText("Customer not found")));
  });
});

describe("Admin Control Plane UI", () => {
  it("AdminOverviewView renders 403 restriction card for non-admin and KPI dashboard for admin", async () => {
    mockFetchImpl = async () => new Response(JSON.stringify({ error: "Forbidden" }), { status: 403 });
    const { getByText, unmount } = wrap(<AdminOverviewView />);
    await waitFor(() => assert.ok(getByText(/Admin Access Restricted/i)));
    unmount();

    mockFetchImpl = async () =>
      new Response(
        JSON.stringify({
          totalShops: 4,
          activeShopsLast7d: 3,
          suspendedShops: 1,
          totals: {
            agentRequestsTotal: 25,
            agentRequestsFailed: 1,
            successRatePct: 96,
            avgLatencyMs: 710,
            voiceRequests: 15,
            textRequests: 7,
            photoImports: 3,
            creditsRecordedPKR: 12000,
            paymentsRecordedPKR: 5000,
            undoCount: 2,
            remindersDraftedCount: 4,
          },
          daily: [
            {
              date: "2026-12-03",
              agentRequestsTotal: 10,
              agentRequestsFailed: 0,
              voiceRequests: 6,
              textRequests: 3,
              photoImports: 1,
              creditsRecordedCount: 4,
              creditsRecordedPKR: 4000,
              paymentsRecordedCount: 2,
              paymentsRecordedPKR: 1500,
              undoCount: 1,
              remindersDraftedCount: 2,
              totalLatencyMs: 6500,
            },
          ],
          projectId: "khata-agent-516521",
        }),
        { status: 200 }
      );
    const adminView = wrap(<AdminOverviewView />);
    await waitFor(() => assert.ok(adminView.getByText("96%")));
    assert.ok(adminView.getByText("710ms"));
  });

  it("AdminShopsView suspends a shop and AdminAuditView filters logs", async () => {
    mockPathname = "/admin/shops";
    mockFetchImpl = async (url: string, init?: RequestInit) => {
      if (init?.method === "PATCH") {
        return new Response(
          JSON.stringify({
            shop: {
              shopId: "shop-a",
              name: "Bismillah Kiryana",
              ownerName: "Owner A",
              language: "roman",
              status: "suspended",
              customerCount: 6,
              txCount: 9,
              lastActiveAt: new Date().toISOString(),
              createdAt: new Date().toISOString(),
            },
          }),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({
          shops: [
            {
              shopId: "shop-a",
              name: "Bismillah Kiryana",
              ownerName: "Owner A",
              language: "roman",
              status: "active",
              customerCount: 6,
              txCount: 9,
              lastActiveAt: new Date().toISOString(),
              createdAt: new Date().toISOString(),
            },
          ],
          total: 1,
        }),
        { status: 200 }
      );
    };

    const shopsView = wrap(<AdminShopsView />);
    await waitFor(() => assert.ok(shopsView.getByText("Bismillah Kiryana")));
    fireEvent.click(shopsView.getByText("Suspend"));
    await waitFor(() => assert.ok(shopsView.getByText("Activate")));
    shopsView.unmount();

    mockPathname = "/admin/audit";
    mockFetchImpl = async () =>
      new Response(
        JSON.stringify({
          logs: [
            {
              id: "l1",
              kind: "admin_action",
              shopId: "shop-a",
              actorUid: "admin-1",
              action: "suspend_shop",
              status: "ok",
              createdAt: new Date().toISOString(),
            },
          ],
        }),
        { status: 200 }
      );

    const auditView = wrap(<AdminAuditView />);
    await waitFor(() => assert.ok(auditView.getByText("suspend_shop")));
    fireEvent.click(auditView.getByText("Errors"));
    fireEvent.click(auditView.getByText("Admin Actions"));
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    URL.createObjectURL = () => "blob:csv";
    URL.revokeObjectURL = () => {};
    fireEvent.click(auditView.getByText("CSV"));
    URL.createObjectURL = origCreate;
    URL.revokeObjectURL = origRevoke;
  });
});
