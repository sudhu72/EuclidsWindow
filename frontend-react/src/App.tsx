import { Suspense, lazy, useCallback, useEffect, useState } from "react";
import TabMenu from "./TabMenu";
import { applyTeacherAccess } from "./Classes";
import { openPractice } from "./euclidLink";
import AccessDock from "./AccessDock";
import TranslationPanel from "./TranslationPanel";
import { installKeyScroll } from "./keyScroll";
import { useLanguage, useLanguages } from "./language";
import Lesson from "./Lesson";
import Discover from "./Discover";
import Practice from "./Practice";
import Today from "./Today";
import TutorStatus from "./TutorStatus";
import type { Step } from "./learningApi";
import { LEVELS, useLevel } from "./level";
import { levelHint, levelLabel, levelTitle } from "./levelLabels";
import { useAuth } from "./auth";

// Core destinations ship in the main bundle; everything else loads the first
// time it is opened, so the first page load stays small on a phone.
const Library = lazy(() => import("./Library"));
const Write = lazy(() => import("./Write"));
const Notebook = lazy(() => import("./Notebook"));
const Labs = lazy(() => import("./Labs"));
const Settings = lazy(() => import("./Settings"));
const Evaluation = lazy(() => import("./Evaluation"));
const Symbols = lazy(() => import("./Symbols"));
const Resources = lazy(() => import("./Resources"));
const Prompts = lazy(() => import("./Prompts"));
const ConceptGraph = lazy(() => import("./ConceptGraph"));
const MathMap = lazy(() => import("./MathMap"));
const Gallery = lazy(() => import("./Gallery"));
const Euclid = lazy(() => import("./Euclid"));
const Quest = lazy(() => import("./Quest"));
const Classes = lazy(() => import("./Classes"));
const EarlyMaths = lazy(() => import("./EarlyMaths"));
const Paths = lazy(() => import("./Paths"));
const About = lazy(() => import("./About"));
const Syllabi = lazy(() => import("./Syllabi"));
const Usage = lazy(() => import("./Usage"));
const CompassRoom = lazy(() => import("./CompassRoom"));
const WhereUsed = lazy(() => import("./WhereUsed"));
const Login = lazy(() => import("./Login"));

type Tab =
  | "today" | "learn" | "discover" | "practice" | "write" | "labs" | "library" | "notebook"
  | "symbols" | "resources" | "prompts" | "concepts" | "mathmap"
  | "gallery" | "euclid" | "quest" | "classes" | "early" | "paths" | "syllabi" | "compass" | "uses" | "about" | "settings" | "usage" | "eval" | "login";

/** Primary destinations, always visible as labelled tabs (a bottom bar on
 *  phones). Five, so a new learner sees where to start rather than a menu. */
const TABS: [Tab, string][] = [
  ["today", "Today"],
  ["learn", "Learn"],
  ["practice", "Practice"],
  ["write", "Write"],
];

/** Learn's third way in: work it out yourself. Not a tab of its own; Learn
 *  stays highlighted while it is open. */
const LEARN_MODES = new Set<Tab>(["learn", "discover"]);

/** Everything else, in three short menus a learner can scan: things to
 *  make and explore, the learner's own work, and help and reference (a "?"
 *  by Settings). None is longer than eight items. */
type Group = { title: string; items: [Tab, string, string][] };
const EXPLORE_GROUPS: Group[] = [
  { title: "Make and play", items: [["early", "Early maths (K–5)", "🧸"], ["compass", "The Compass Room", "⊙"], ["labs", "Labs", "⚗"], ["quest", "Math Quest", "★"]] },
  {
    title: "Maps",
    items: [
      ["concepts", "Concept Graph", "◌"],
      ["uses", "Where maths is used", "⌖"],
      ["mathmap", "Map of Mathematics", "◈"],
      ["gallery", "Cogito Gallery", "◉"],
      ["euclid", "Euclid's Elements", "△"],
    ],
  },
];
const WORK_GROUPS: Group[] = [
  { title: "Your work", items: [["paths", "Learning paths", "🧭"], ["syllabi", "Syllabi", "📋"], ["notebook", "Notebook", "✎"], ["library", "Library", "▤"], ["classes", "Classes", "👥"]] },
];
const HELP_GROUPS: Group[] = [
  { title: "Reference", items: [["symbols", "Symbols", "𝑥"], ["resources", "Resources", "☰"], ["prompts", "Prompt Library", "❖"]] },
  { title: "About", items: [["about", "Why “Euclid’s Window”", "◇"]] },
];
const ids = (gs: Group[]) => new Set<string>(gs.flatMap((g) => g.items.map(([id]) => id)));
const EXPLORE_IDS = ids(EXPLORE_GROUPS), WORK_IDS = ids(WORK_GROUPS), HELP_IDS = ids(HELP_GROUPS);
const EXPLORE: [Tab, string, string][] = [...[...EXPLORE_GROUPS, ...WORK_GROUPS, ...HELP_GROUPS].flatMap((g) => g.items), ["discover", "Discover", "?"]];

/** Utility destinations, shown as icon buttons in the right-hand cluster. */
const UTILITY: [Tab, string, string][] = [
  ["settings", "Settings", "M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4zM19.4 15a1.5 1.5 0 0 0 .3 1.65l.05.05a1.83 1.83 0 1 1-2.6 2.6l-.05-.06a1.5 1.5 0 0 0-2.56 1.07v.15a1.83 1.83 0 1 1-3.66 0v-.08a1.5 1.5 0 0 0-2.63-1.07l-.06.06a1.83 1.83 0 1 1-2.59-2.6l.05-.05A1.5 1.5 0 0 0 4.58 14H4.1a1.83 1.83 0 0 1 0-3.66h.08A1.5 1.5 0 0 0 5.25 7.7l-.05-.06a1.83 1.83 0 1 1 2.59-2.59l.06.05a1.5 1.5 0 0 0 2.56-1.07V4.1a1.83 1.83 0 0 1 3.66 0v.08a1.5 1.5 0 0 0 2.56 1.07l.05-.05a1.83 1.83 0 1 1 2.6 2.59l-.06.06a1.5 1.5 0 0 0 1.08 2.53h.15a1.83 1.83 0 0 1 0 3.66h-.08a1.5 1.5 0 0 0-1.07.96z"],
  // Usage & cost (admins only): a receipt
  ["usage", "Usage & cost", "M6 3h12v18l-3-2-3 2-3-2-3 2V3zM9 8h6M9 12h6M9 16h3"],
  ["eval", "Evaluation", "M3.5 20.5h17M7 20.5v-6.5M12 20.5V5.5M17 20.5v-10"],
];

const ALL_IDS = new Set<string>([...TABS, ...EXPLORE, ...UTILITY].map(([id]) => id));
ALL_IDS.add("login");

/**
 * Retired tabs and where their links land now: Chat became Learn's Ask
 * mode, Solve became Practice's "Your own problem".
 */
const RETIRED: Record<string, Tab> = { chat: "learn", solve: "practice" };

/** `/app#notebook` opens straight into that tab, so links can deep-link here. */
function tabFromHash(): Tab {
  const id = window.location.hash.replace(/^#/, "");
  return ALL_IDS.has(id) ? (id as Tab) : RETIRED[id] ?? "today";
}

function retiredFromHash(): string | null {
  const id = window.location.hash.replace(/^#/, "");
  return id in RETIRED ? id : null;
}

export default function App() {
  const [lang, setLang] = useLanguage();
  const langs = useLanguages();
  // Arrow keys, Page Up/Down, Home/End and Space scroll the page, wherever focus is.
  useEffect(installKeyScroll, []);
  const [tab, setTabState] = useState<Tab>(tabFromHash);
  // Arrived by an old #chat / #solve link: open the mode that replaced it.
  const [askMode, setAskMode] = useState(() => retiredFromHash() === "chat");
  // which top-bar menu is open: Explore, My work, or Help & reference
  const [openMenu, setOpenMenu] = useState<"explore" | "work" | "help" | null>(null);
  const closeMenu = useCallback(() => setOpenMenu(null), []);

  const setTab = (next: Tab) => {
    setTabState(next);
    setOpenMenu(null);
    window.history.replaceState(null, "", next === "today" ? " " : `#${next}`);
    if (next !== "learn") setReturnTo(null);
  };

  const [level, setLevel] = useLevel();
  // Practice keeps its problem and boxes while you look something up.
  const [practiceOpened, setPracticeOpened] = useState(false);
  useEffect(() => {
    if (tab === "practice") setPracticeOpened(true); // however we got here: click, link or hash
  }, [tab]);
  const [practiceSeed, setPracticeSeed] = useState<string | null>(() => (retiredFromHash() === "solve" ? "own" : null));
  const [returnTo, setReturnTo] = useState<Tab | null>(null);

  // A prompt, concept or visualization chosen elsewhere is handed to Learn.
  const [seedTopic, setSeedTopic] = useState<string | null>(null);
  const [seedProbe, setSeedProbe] = useState(false);
  // A question for the tutor's Ask mode, asked at once on arrival.
  const [seedAsk, setSeedAsk] = useState<string | null>(null);
  const askTutor = (question: string) => {
    setSeedAsk(question);
    setTab("learn");
  };
  const askInLearn = (question: string, probeFirst = false) => {
    setSeedTopic(question);
    setSeedProbe(probeFirst);
    setTab("learn");
  };
  const learnFromPractice = (question: string) => {
    askInLearn(question);
    setReturnTo("practice");
  };
  /** From a finished lesson to problems on the same idea. */
  const practiseTopic = async (topic: string) => {
    let source = "mixed";
    try {
      const r = await fetch(`/api/practice/stream-for?${new URLSearchParams({ topic })}`);
      if (r.ok) source = (await r.json()).source || "mixed";
    } catch { /* the mixed stream still works */ }
    setPracticeSeed(source);
    setTab("practice");
  };
  // An access profile a teacher set for this learner follows them in.
  useEffect(() => void applyTeacherAccess(), []);
  // An Early maths game asked for by a learning path.
  const [earlyStart, setEarlyStart] = useState<string | null>(null);
  // Any page can open Practice on a stream (see euclidLink.openPractice).
  useEffect(() => {
    const go = (e: Event) => {
      setPracticeSeed((e as CustomEvent<string>).detail);
      setTab("practice");
    };
    window.addEventListener("ew:practice", go);
    return () => window.removeEventListener("ew:practice", go);
  }, []);
  const onStep = (step: Step) => {
    if (step.tab === "learn" && step.topic) askInLearn(step.topic, step.kind === "probe");
    else if (step.tab === "practice") {
      setPracticeSeed(step.source || null);
      setTab("practice");
    } else if (ALL_IDS.has(step.tab)) setTab(step.tab as Tab);
  };

  useEffect(() => {
    const onHashChange = () => {
      const retired = retiredFromHash();
      if (retired === "chat") setAskMode(true);
      if (retired === "solve") setPracticeSeed("own");
      setTabState(tabFromHash());
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);


  // Each tab names the page, and on a phone the active tab stays in view.
  useEffect(() => {
    const label = [...TABS, ...EXPLORE, ...UTILITY].find(([id]) => id === tab)?.[1];
    document.title = label ? `${label} · Euclid's Window` : "Euclid's Window";
    document.querySelector(".tabs .tab.on")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [tab]);

  const exploreActive = EXPLORE_IDS.has(tab);
  const { user, loading: authLoading, logout } = useAuth();

  return (
    <div className="app">
      <a className="skip-link" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById("main")?.focus(); }}>
        Skip to content
      </a>
      <header className="topbar">
        <div className="brand">Euclid&rsquo;s Window</div>
        <nav className="tabs">
          {TABS.map(([id, label]) => (
            <button key={id} className={tab === id || (id === "learn" && LEARN_MODES.has(tab)) ? "tab on" : "tab"} onClick={() => setTab(id)} aria-current={tab === id ? "page" : undefined}>
              {label}
            </button>
          ))}

          <TabMenu
            label="Explore" button="Explore" current={tab} active={exploreActive}
            groups={[
              ...EXPLORE_GROUPS,
              // On phones the icons by Settings leave the bar; help, reference and the app's pages live here instead.
              ...HELP_GROUPS.map((g) => ({ ...g, phoneOnly: true })),
              { title: "App", phoneOnly: true, items: UTILITY.filter(([id]) => id !== "usage" || user?.is_admin).map(([id, label]) => [id, label, "⚙"] as [Tab, string, string]) },
            ]}
            open={openMenu === "explore"} onToggle={() => setOpenMenu((m) => (m === "explore" ? null : "explore"))} onClose={closeMenu}
            onPick={(id) => setTab(id as Tab)}
          />
          <TabMenu
            label="My work" button="My work" current={tab} active={WORK_IDS.has(tab)} groups={WORK_GROUPS}
            open={openMenu === "work"} onToggle={() => setOpenMenu((m) => (m === "work" ? null : "work"))} onClose={closeMenu}
            onPick={(id) => setTab(id as Tab)}
          />

          <span className="tab-divider" aria-hidden="true" />
          <TabMenu
            label="Help and reference" className="tab-menu-icon-btn phone-hide" current={tab} active={HELP_IDS.has(tab)} groups={HELP_GROUPS}
            button={
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="9" /><path d="M9.5 9.2a2.6 2.6 0 0 1 5 1c0 1.8-2.5 2.3-2.5 4" /><path d="M12 17.4h.01" />
              </svg>
            }
            open={openMenu === "help"} onToggle={() => setOpenMenu((m) => (m === "help" ? null : "help"))} onClose={closeMenu}
            onPick={(id) => setTab(id as Tab)}
          />
          {UTILITY.filter(([id]) => id !== "usage" || user?.is_admin).map(([id, label, d]) => (
            <button
              key={id}
              className={tab === id ? "tab tab-icon on" : "tab tab-icon"}
              onClick={() => setTab(id)}
              title={label}
              aria-label={label}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
                   strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d={d} />
              </svg>
            </button>
          ))}
        </nav>
        <nav className="links">
          <select
            className="level-pick"
            value={level}
            onChange={(e) => setLevel(e.target.value)}
            title={levelTitle(level)}
            aria-label="Learner level, used by every tab"
          >
            {LEVELS.map((l) => (
              <option key={l} value={l} title={levelHint(l)}>{levelLabel(l)}</option>
            ))}
          </select>
          <select
            className="level-pick lang-pick"
            value={lang}
            onChange={(e) => setLang(e.target.value)}
            aria-label="Language for read-aloud and translation"
            title="Read-aloud speaks this language, and 🌐 shows text in it"
          >
            {langs.map((l) => <option key={l.code} value={l.code}>{l.native}</option>)}
          </select>
          {authLoading ? null : user ? (
            <>
              <span className="badge">{user.name || user.email}</span>
              <button className="btn-ghost" onClick={logout}>
                Log out
              </button>
            </>
          ) : (
            <button
              className="btn-ghost"
              onClick={() => setTab("login")}
              title="Optional — the app works fully without an account. Logging in just saves your lessons and conversations to your account instead of anonymously."
            >
              Log in
            </button>
          )}
        </nav>
      </header>
      <TutorStatus />
      <AccessDock />
      <TranslationPanel />
      <main className="main" id="main" tabIndex={-1}>
        {/* Every screen has one top-level heading naming it, for heading navigation. */}
        <h1 className="sr-only">{[...TABS, ...EXPLORE, ...UTILITY].find(([id]) => id === tab)?.[1] ?? "Euclid's Window"}</h1>
        {(practiceOpened || tab === "practice") && (
          <div className="tab-keepalive" hidden={tab !== "practice"}>
            <Practice onAsk={learnFromPractice} seedSource={practiceSeed} onSeedUsed={() => setPracticeSeed(null)} />
          </div>
        )}
        {returnTo && tab === "learn" && (
          <button className="return-bar" onClick={() => setTab(returnTo)}>
            ↩ Back to your problem
          </button>
        )}
        <Suspense fallback={<div className="status" role="status">Loading…</div>}>
        {tab === "practice" ? null : tab === "today" ? (
          <Today onStep={onStep} onPractice={(t) => void practiseTopic(t)} />
        ) : tab === "discover" ? (
          <Discover />
        ) : tab === "write" ? (
          <Write onAsk={askTutor} />
        ) : tab === "labs" ? (
          <Labs onAsk={askInLearn} />
        ) : tab === "notebook" ? (
          <Notebook />
        ) : tab === "library" ? (
          <Library />
        ) : tab === "symbols" ? (
          <Symbols />
        ) : tab === "resources" ? (
          <Resources />
        ) : tab === "prompts" ? (
          <Prompts onAsk={askInLearn} />
        ) : tab === "concepts" ? (
          <ConceptGraph onAsk={askInLearn} />
        ) : tab === "uses" ? (
          <WhereUsed onAsk={askInLearn} />
        ) : tab === "mathmap" ? (
          <MathMap onAsk={askInLearn} />
        ) : tab === "gallery" ? (
          <Gallery onAsk={askInLearn} />
        ) : tab === "euclid" ? (
          <Euclid
            onAsk={askInLearn}
            onPractice={() => { setPracticeSeed("euclid"); setTab("practice"); }}
            onProve={(ref) => openPractice("proofs", `proof/${ref}`)}
          />
        ) : tab === "quest" ? (
          <Quest />
        ) : tab === "early" ? (
          <EarlyMaths key={earlyStart ?? "menu"} start={earlyStart} />
        ) : tab === "syllabi" ? (
          <Syllabi />
        ) : tab === "compass" ? (
          <CompassRoom onAsk={askInLearn} />
        ) : tab === "about" ? (
          <About onAsk={askInLearn} />
        ) : tab === "paths" ? (
          <Paths onAsk={askInLearn} onEarly={(a) => { setEarlyStart(a); setTab("early"); }} />
        ) : tab === "classes" ? (
          <Classes onLesson={(t) => askInLearn(t)} onPractice={(t) => void practiseTopic(t)} />
        ) : tab === "settings" ? (
          <Settings />
        ) : tab === "usage" ? (
          <Usage />
        ) : tab === "eval" ? (
          <Evaluation />
        ) : tab === "login" ? (
          <Login onDone={() => setTab("learn")} />
        ) : (
          <Lesson seedTopic={seedTopic} seedProbe={seedProbe} onSeedUsed={() => setSeedTopic(null)} askMode={askMode} onPractice={(t) => void practiseTopic(t)} seedAsk={seedAsk} onSeedAskUsed={() => setSeedAsk(null)} />
        )}
        </Suspense>
      </main>
    </div>
  );
}
