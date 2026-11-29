// Each website placement directs travelers to the matching approved App Store page.
const app = "https://apps.apple.com/app/id6835590432";
function storeLink(page: string, campaign: string): string {
  return `${app}?ppid=${page}&amp;pt=129814520&amp;ct=${campaign}&amp;mt=8`;
}
const kyoto = storeLink("ff41129c-9483-4611-9fa2-5b3d63492cf0", "kyoto-web-guide");
const taipei = storeLink("9c20c857-fa3f-45f3-9049-a8b99f711f52", "taipei-web-guide");
const faceToFace = storeLink("8e617931-e1ad-44e4-a8c1-a46625003fe6", "face-web-guide");
const offline = storeLink("acc8096e-c4f3-4313-b453-67c092e87ee3", "offline-web-guide");

export const homepage = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Lively • Face-to-face voice translation</title>
    <meta
      name="description"
      content="Speak face to face on one iPhone. Follow a bilingual conversation, translate a menu, or prepare supported languages for offline travel with Lively."
    />
    <style>
      :root {
        color-scheme: light dark;
        --paper: #faf7f2;
        --ink: #252238;
        --muted: #575568;
        --line: #d9d4d4;
        --violet: #5441bf;
        --tint: #eeeafa;
        --coral: #f8e6df;
        --surface: #fffdfa;
        --button: #4935af;
        font:
          17px/1.55 system-ui,
          sans-serif;
        background: var(--paper);
        color: var(--ink);
      }
      * {
        box-sizing: border-box;
      }
      body {
        max-width: 72rem;
        margin: auto;
        padding: 0 clamp(1.2rem, 5vw, 4rem);
      }
      a {
        color: var(--violet);
        text-underline-offset: 0.22em;
      }
      a:hover {
        text-decoration-thickness: 2px;
      }
      a:focus-visible {
        outline: 3px solid var(--violet);
        outline-offset: 5px;
      }
      header,
      footer {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 1rem;
      }
      header {
        min-height: 5rem;
        border-bottom: 1px solid var(--line);
      }
      .brand {
        font-size: 1.7rem;
        font-weight: 780;
        letter-spacing: -0.075em;
      }
      .hero {
        display: grid;
        grid-template-columns: 0.95fr 1.05fr;
        align-items: center;
        gap: clamp(2rem, 5vw, 5rem);
        padding: clamp(3rem, 7vw, 6.5rem) 0;
      }
      .hero h1 {
        font-family: Georgia, serif;
        font-weight: 400;
        font-size: clamp(3.4rem, 6vw, 5.8rem);
        line-height: 0.98;
        letter-spacing: -0.057em;
        margin: 0 0 1.5rem;
      }
      .intro {
        max-width: 32rem;
        margin: 0 0 1.6rem;
        color: var(--muted);
        font-size: 1.12rem;
      }
      .download {
        display: inline-block;
        background: var(--button);
        color: white;
        border-radius: 2rem;
        padding: 0.72rem 1.2rem;
        font-weight: 650;
        text-decoration: none;
      }
      .download:hover {
        text-decoration: underline;
      }
      .example {
        margin: 0;
        padding: clamp(1.1rem, 3vw, 2rem);
        background: var(--surface);
        border: 1px solid var(--line);
        border-radius: 1.3rem;
      }
      .example figcaption {
        font-size: 0.9rem;
        font-weight: 700;
        margin-bottom: 1.2rem;
      }
      .turn {
        padding: 0.9rem 1rem;
        border-radius: 1rem;
        background: var(--tint);
        margin: 0 1.4rem 0.8rem 0;
      }
      .reply {
        background: var(--coral);
        margin: 0 0 0 1.4rem;
      }
      .turn p {
        margin: 0;
      }
      .turn p + p {
        padding-top: 0.4rem;
        border-top: 1px solid var(--line);
        margin-top: 0.4rem;
        color: var(--muted);
      }
      .turn [lang] {
        font-family: system-ui, sans-serif;
      }
      .more {
        border-top: 1px solid var(--line);
        padding: 2rem 0 2.8rem;
      }
      .more h2 {
        font:
          400 2rem/1.1 Georgia,
          serif;
        letter-spacing: -0.035em;
        margin: 0 0 1.3rem;
      }
      .uses {
        display: grid;
        grid-template-columns: repeat(3, 1fr);
        gap: 2rem;
      }
      .uses h3 {
        margin: 0.25rem 0;
        font-size: 1rem;
      }
      .uses p {
        color: var(--muted);
        margin: 0 0 0.5rem;
      }
      footer {
        border-top: 1px solid var(--line);
        padding: 1.25rem 0 2rem;
        font-size: 0.88rem;
      }
      footer nav {
        display: flex;
        flex-wrap: wrap;
        gap: 1rem;
      }
      @media (prefers-color-scheme: dark) {
        :root {
          --paper: #191822;
          --ink: #f5f1fc;
          --muted: #c4becd;
          --line: #46414f;
          --violet: #c3b8ff;
          --tint: #312b48;
          --coral: #402e30;
          --surface: #22202c;
          --button: #5941bf;
        }
      }
      @media (max-width: 700px) {
        header {
          min-height: 4rem;
        }
        .hero {
          grid-template-columns: 1fr;
          gap: 1.6rem;
          padding: 2.2rem 0;
        }
        .hero h1 {
          font-size: clamp(2.9rem, 12vw, 4.4rem);
          max-width: 14ch;
          margin-bottom: 1rem;
        }
        .intro {
          font-size: 1rem;
        }
        .uses {
          grid-template-columns: 1fr;
          gap: 1.1rem;
        }
        .uses article + article {
          border-top: 1px solid var(--line);
          padding-top: 1rem;
        }
        footer {
          align-items: flex-start;
        }
      }
    </style>
  </head>
  <body>
    <header><span class="brand">Lively</span><a href="/support">Support</a></header>
    <main>
      <section class="hero" aria-labelledby="headline">
        <div>
          <h1 id="headline">Talk face to face on one phone.</h1>
          <p class="intro">
            Put your iPhone between you and speak in your own languages. Each person reads the translation from their side. Switch
            to the transcript to check the reply together.
          </p>
          <a class="download" href="${kyoto}">Get Lively on the App Store</a>
        </div>
        <figure class="example">
          <figcaption>At the station in Kyoto</figcaption>
          <div class="turn">
            <p>Which platform does it leave from?</p>
            <p lang="ja">何番ホームから出ますか？</p>
          </div>
          <div class="turn reply">
            <p lang="ja">三番ホームです。次の電車は十時に出ます。</p>
            <p>Platform three. The next train leaves at ten.</p>
          </div>
        </figure>
      </section>
      <section class="more" aria-labelledby="travel">
        <h2 id="travel">On your trip</h2>
        <div class="uses">
          <article>
            <h3>At a ticket machine in Taipei</h3>
            <p>Ask where to buy a ticket and read the answer in English or Chinese.</p>
            <a href="${taipei}">See the Taipei conversation</a>
          </article>
          <article>
            <h3>Across the table</h3>
            <p>Turn each language toward its reader on the same iPhone.</p>
            <a href="${faceToFace}">See face-to-face translation</a>
          </article>
          <article>
            <h3>Before going offline</h3>
            <p>Download a supported language pair before you leave. Add a voice to hear translations aloud.</p>
            <a href="${offline}">See offline translation</a>
          </article>
        </div>
      </section>
    </main>
    <footer>
      <span>Lively</span>
      <nav aria-label="Legal and support">
        <a href="/support">Support</a><a href="/privacy">Privacy</a><a href="/terms">Terms</a>
      </nav>
    </footer>
  </body>
</html>`;
