import { useEffect, useState } from 'react';

import type { PictureNames, PictureSides } from '../diff/pictures';
import { bridge } from '../lib/bridge';

/** Before and after, side by side, at the same size. */
export default function PictureDiff({ names, otherwise }: { names: PictureNames; otherwise: string }) {
  const { path, before, after } = names;
  const [sides, setSides] = useState<PictureSides | null>(null);
  const [asked, setAsked] = useState(false);

  useEffect(() => {
    let here = true;
    void bridge.diffPictures({ path, before, after }).then((answer) => {
      if (!here) return;
      setSides(answer.ok ? answer.value : null);
      setAsked(true);
    });
    return () => {
      here = false;
    };
  }, [path, before, after]);

  if (asked && sides?.before == null && sides?.after == null) return <p className="diffview__whole">{otherwise}</p>;

  const drawn = [
    { label: 'Before', wanted: before, src: sides?.before },
    { label: 'After', wanted: after, src: sides?.after },
  ].filter((one) => one.wanted !== null);
  return (
    <div className="diffview__pictures">
      {drawn.map((one) => (
        <figure className="diffview__picture" key={one.label}>
          <div className="diffview__frame">
            {one.src == null ? (
              asked ? 'Not on this computer' : null
            ) : (
              <img src={one.src} alt={`${one.label}: ${path}`} />
            )}
          </div>
          <figcaption>{one.label}</figcaption>
        </figure>
      ))}
    </div>
  );
}
