import { useEffect, useRef, useState } from 'react';
import light from '../assets/illustrations/grid-hero-light.webp';
import dark from '../assets/illustrations/grid-hero-dark.webp';
import { useTheme } from '../theme/useTheme.js';

const artwork = { light, dark };

export default function ThemeArtwork({ className }) {
  const { theme } = useTheme();
  const [initial] = useState(theme);
  const [ready, setReady] = useState(false);
  const container = useRef(null);

  useEffect(() => {
    let mounted = true;
    const images = Array.from(container.current.children);
    Promise.all(images.map(image => image.decode())).then(
      () => { if (mounted) setReady(true); },
      () => { /* Keep the original artwork if the alternate cannot load. */ },
    );
    return () => { mounted = false; };
  }, []);

  // An opaque base under a single fading layer avoids a translucent midpoint.
  return (
    <div ref={container} className={`theme-artwork ${className}`} aria-hidden="true"
      data-alternate={ready && theme !== initial ? '' : undefined}>
      <img src={artwork[initial]} alt="" />
      <img src={initial === 'dark' ? light : dark} alt="" fetchPriority="low" />
    </div>
  );
}
