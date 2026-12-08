import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

/**
 * A code box plus a Copy button. The Clipboard API needs a secure context,
 * which a LAN address over plain http is not; there the text is selected
 * instead, so Ctrl+C still works.
 */
export function CopyRow({ text }) {
  const { t } = useTranslation();
  const codeRef = useRef(null);
  const timer = useRef(null);
  const [state, setState] = useState('copy');

  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setState('copied');
    } catch {
      const range = document.createRange();
      range.selectNodeContents(codeRef.current);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      setState('selectToCopy');
    }
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setState('copy'), 1600);
  };

  return (
    <div className="copyable">
      <code ref={codeRef}>{text}</code>
      <button className="copy" type="button" onClick={copy}>{t(`common.${state}`)}</button>
    </div>
  );
}

export function MetaRow({ pairs }) {
  return (
    <dl className="meta">
      {pairs.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{String(value)}</dd>
        </div>
      ))}
    </dl>
  );
}

export function LogBox({ entries }) {
  const { t } = useTranslation();
  return (
    <div className="log">
      {!entries || entries.length === 0
        ? <div>{t('common.noTraffic')}</div>
        // Log lines are not unique, so position is the only stable key.
        // eslint-disable-next-line react/no-array-index-key
        : entries.map((entry, index) => <div key={index}>{entry.text}</div>)}
    </div>
  );
}

/** "42s", "5m", "3h" - through the translation files, so units can change. */
export function useUptime() {
  const { t } = useTranslation();
  return (timestamp) => {
    const seconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
    if (seconds < 60) return t('duration.seconds', { count: seconds });
    if (seconds < 3600) return t('duration.minutes', { count: Math.floor(seconds / 60) });
    return t('duration.hours', { count: Math.floor(seconds / 3600) });
  };
}

/** A Stop button that disables itself while its request is in flight. */
export function StopButton({ onStop }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const click = async () => {
    setBusy(true);
    const ok = await onStop();
    if (!ok) setBusy(false); // on success the entry disappears anyway
  };
  return (
    <button className="ghost" type="button" disabled={busy} onClick={click}>
      {t('common.stop')}
    </button>
  );
}
