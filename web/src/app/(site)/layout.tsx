import "./stage.css";

/** Turn the stage on before first paint, so a refresh never flashes the stacked no-JS layout. */
const BOOT = `document.documentElement.classList.add("st-on","rv-on")`;

export default function LandingLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: BOOT }} />
      {children}
    </>
  );
}
