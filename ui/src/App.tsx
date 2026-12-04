import { lazy, Suspense, useEffect } from "react";
import { LightsLoader } from "./components/Bits";
import { Shell } from "./components/Shell";
import { RACES, raceHref } from "./lib/data";
import { navigate, useLocation, useScrollOnNavigate } from "./lib/router";

const Home = lazy(() => import("./features/home/Home").then((m) => ({ default: m.Home })));
const RacePage = lazy(() => import("./features/race/RacePage").then((m) => ({ default: m.RacePage })));
const DriversPage = lazy(() => import("./features/drivers/DriversPage").then((m) => ({ default: m.DriversPage })));
const CircuitsPage = lazy(() => import("./features/circuits/CircuitsPage").then((m) => ({ default: m.CircuitsPage })));
const TeamsPage = lazy(() => import("./features/teams/TeamsPage").then((m) => ({ default: m.TeamsPage })));
const ModelPage = lazy(() => import("./features/model/ModelPage").then((m) => ({ default: m.ModelPage })));
const MethodPage = lazy(() => import("./features/method/MethodPage").then((m) => ({ default: m.MethodPage })));
const RaceLabPage = lazy(() => import("./features/raceLab/RaceLabPage").then((m) => ({ default: m.RaceLabPage })));
const HistoryPage = lazy(() => import("./features/history/HistoryPage").then((m) => ({ default: m.HistoryPage })));
const LeaguePage = lazy(() => import("./features/league/LeaguePage").then((m) => ({ default: m.LeaguePage })));
const GuidePage = lazy(() => import("./features/guide/GuidePage").then((m) => ({ default: m.GuidePage })));
const ErrorAtlasPage = lazy(() => import("./features/analysis/ErrorAtlasPage").then((m) => ({ default: m.ErrorAtlasPage })));
const Ms2Page = lazy(() => import("./features/ms2/Ms2Page").then((m) => ({ default: m.Ms2Page })));

export default function App() {
  const location = useLocation();
  useScrollOnNavigate(location);

  // Old walkthrough links such as #book keep working and are rewritten to their canonical address.
  // Also normalize the pathname back to "/" when navigating via hash links away from a direct pathname like /ms2.
  useEffect(() => {
    const id = window.location.hash.replace(/^#/, "");
    if (id && !id.startsWith("/") && location.path[0] === "method") {
      window.history.replaceState(null, "", `#/method/${id}`);
    } else if (window.location.pathname !== "/" && window.location.hash.startsWith("#/")) {
      window.history.replaceState(null, "", `/${window.location.hash}`);
    }
  }, [location.key, location.path]);
  const [first, second, third] = location.path;
  const section = first ?? "";

  let page;
  switch (section) {
    case "race":
      page = second && third ? <RacePage year={Number(second)} slug={third} /> : <GoLatest />;
      break;
    case "drivers":
      page = <DriversPage reference={second} query={location.query} />;
      break;
    case "circuits":
      page = <CircuitsPage reference={second} query={location.query} />;
      break;
    case "teams":
      page = <TeamsPage reference={second} query={location.query} />;
      break;
    case "model":
      page = <ModelPage />;
      break;
    case "method":
      page = <MethodPage section={second} />;
      break;
    case "race-lab":
      page = <RaceLabPage query={location.query} />;
      break;
    case "analysis":
      page = <ErrorAtlasPage />;
      break;
    case "history":
      page = <HistoryPage query={location.query} />;
      break;
    case "league":
      page = <LeaguePage query={location.query} />;
      break;
    case "guide":
      page = <GuidePage />;
      break;
    case "ms2":
      page = <Ms2Page />;
      break;
    default:
      page = <Home query={location.query} />;
  }

  // The method page is one long document: moving between its sections must not remount it.
  const key = section === "method" ? "method" : location.path.join("/");

  return (
    <Shell section={["race", "race-lab", "analysis", "history", "league", "drivers", "teams", "circuits", "model", "method", "guide", "ms2"].includes(section) ? section : ""}>
      <Suspense fallback={<div className="pt-32"><LightsLoader label="Loading" /></div>}>
        <div key={key}>{page}</div>
      </Suspense>
    </Shell>
  );
}

function GoLatest() {
  useEffect(() => {
    navigate(raceHref(RACES[RACES.length - 1]));
  }, []);
  return null;
}
