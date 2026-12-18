import { useEffect, useState } from 'react';
import type { BrandProfile } from '../../../workspace/src/branding-contract.ts';
import { brandSlots, type BrandSlot } from '../../../workspace/src/branding-contract.ts';
import { useBrowserOperation } from '../account/useBrowserOperation.ts';

export function WorkspaceBranding({ initial, endpoints, readEndpoint, csrf, wordmarkTreatment, nameFallback = 'Uses the workspace name' }: {
  initial: BrandProfile; wordmarkTreatment?: { brightness: number; contrast: number }; endpoints: Record<BrandSlot, string>; readEndpoint: string; csrf: string; nameFallback?: string;
}) {
  const [saved, setSaved] = useState(initial);
  const [file, setFile] = useState<{ slot: BrandSlot; image: File }>();
  const [preview, setPreview] = useState<string>();
  const [notice, setNotice] = useState('');
  const [reloading, setReloading] = useState(false);
  const write = useBrowserOperation(csrf);

  useEffect(() => {
    if (!file) { setPreview(undefined); return; }
    const url = URL.createObjectURL(file.image);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  function apply(slot: BrandSlot, method: 'PUT' | 'DELETE', image?: File) {
    setNotice('');
    const endpoint = `${endpoints[slot]}?expectedRevision=${saved.revision}`;
    void write.submit<BrandProfile>(endpoint, image, next => {
      setSaved(next);
      setFile(undefined);
      setNotice(method === 'PUT' ? 'Image saved.' : 'Image removed.');
    }, method);
  }

  async function reload() {
    setReloading(true);
    try {
      const response = await fetch(readEndpoint);
      if (!response.ok) throw new Error('The current settings could not be loaded.');
      setSaved(await response.json());
      write.clearFailure();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'The current settings could not be loaded.');
    } finally {
      setReloading(false);
    }
  }

  const { branding, name, appOrigin } = saved.profile;
  const conflict = write.failureStatus === 409;
  const busy = write.busy || reloading;
  const activeTreatment = branding?.wordmarkPath === initial.profile.branding?.wordmarkPath ? wordmarkTreatment : undefined;
  const wordmarkStyle = activeTreatment ? {
    filter: `brightness(${activeTreatment.brightness}) contrast(${activeTreatment.contrast})`, mixBlendMode: 'multiply' as const,
  } : undefined;
  const image = (path?: string) => path ? new URL(path, appOrigin).href : undefined;

  return <div className="organization-panels branding-panels">
    <section className="organization-panel"><h2>Branding</h2>
      <p>PNG up to 1 MiB and 2048 pixels per side.</p>
      {notice && <p role="status">{notice}</p>}
      {write.error && <p role="alert">{write.error}</p>}
      {conflict && <button className="secondary-action" disabled={busy} onClick={() => void reload()}>Review current settings</button>}
      {brandSlots.map(slot => {
        const title = slot === 'logo' ? 'Logo' : slot === 'wordmark' ? 'Wordmark' : 'Favicon';
        const current = image(branding?.[`${slot}Path`]);
        const selected = file?.slot === slot ? file.image : undefined;
        return <section className={`brand-slot brand-slot-${slot}`} key={slot}>
          <h3>{title}</h3>
          {selected && preview ? <img src={preview} alt={`Selected ${slot}`} />
            : current ? <img src={current} alt={`Saved ${slot}`} style={slot === 'wordmark' ? wordmarkStyle : undefined} />
              : <p>{slot === 'favicon' ? branding?.logoPath ? 'Uses the logo' : 'Uses the default icon'
                : slot === 'wordmark' ? nameFallback : 'Optional'}</p>}
          {selected && <p className="brand-file">Selected file: {selected.name}</p>}
          <div className="brand-actions">
            <label className="brand-picker secondary-action editorial-button">
              {selected ? 'Choose another PNG' : current ? 'Replace' : 'Choose PNG'}
              <input aria-label={`Choose ${title.toLowerCase()} PNG`} type="file" accept="image/png,.png" disabled={busy} onChange={event => {
                const image = event.target.files?.[0];
                event.target.value = '';
                if (image) {
                  setNotice('');
                  if (!conflict) write.clearFailure();
                  if (image.size > 1_048_576) { setNotice('Choose a PNG up to 1 MiB.'); return; }
                  setFile({ slot, image });
                }
              }} />
            </label>
            {selected ? <>
              <button type="button" className="primary-action editorial-button" disabled={busy || conflict} onClick={() => apply(slot, 'PUT', selected)}>Save image</button>
              <button type="button" className="brand-text-action" disabled={busy} onClick={() => setFile(undefined)}>Cancel</button>
            </> : current && <button type="button" className="brand-text-action" disabled={busy || conflict}
              onClick={() => apply(slot, 'DELETE')}>Remove {slot}</button>}
          </div>
        </section>;
      })}
    </section>
    <section className="organization-panel"><h2>Header preview</h2>
      <div className="brand-preview" aria-label={name}>
        {branding?.logoPath && <img className="brand-preview-logo" src={image(branding.logoPath)} alt="" />}
        {branding?.wordmarkPath ? <img className="brand-preview-wordmark" src={image(branding.wordmarkPath)} alt="" style={wordmarkStyle} /> : <strong>{name}</strong>}
      </div>
      <p>Favicon: {branding?.faviconPath ? 'Uses the separate favicon' : branding?.logoPath ? 'Uses the logo' : 'Uses the default icon'}</p>
    </section>
  </div>;
}
