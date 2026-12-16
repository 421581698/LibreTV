import './hero.css';
import './home-compact.css';
import { IpadEditionHome } from '@/components/ipad-edition/IpadEditionHome';

export default function IpadEditionPage() {
  return (
    <>
      {/* Start public catalogue transfer while the HTML parser discovers scripts.
          Private deployments retain their normal authenticated request flow. */}
      {process.env.PUBLIC_BROWSE_MODE === 'true' ? (
        <>
          <link rel="preload" as="fetch" href="/api/ipad-edition/trending" crossOrigin="anonymous" />
          <link rel="preconnect" href="https://image.tmdb.org" />
          <link rel="dns-prefetch" href="https://image.tmdb.org" />
        </>
      ) : null}
      <IpadEditionHome />
    </>
  );
}
