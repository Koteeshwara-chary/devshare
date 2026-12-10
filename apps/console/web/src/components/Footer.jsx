import { Trans } from 'react-i18next';

/** The one site-wide footer. Edit the contact here (text lives in translation.json). */
const CONTACT_EMAIL = 'koteshwarchary6@gmail.com';

export default function Footer() {
  return (
    <footer className="wrap foot">
      <p>
        <Trans
          i18nKey="app.contribute"
          values={{ email: CONTACT_EMAIL }}
          components={{ mail: <a href={`mailto:${CONTACT_EMAIL}`} /> }}
        />
      </p>
    </footer>
  );
}
