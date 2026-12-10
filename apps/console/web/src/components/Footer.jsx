import { Trans } from 'react-i18next';
import Link from '@mui/material/Link';
import Typography from '@mui/material/Typography';
import { styled } from '@mui/material/styles';
import { Wrap } from './ui';

/** The one site-wide footer. Edit the contact here (text lives in translation.json). */
const CONTACT_EMAIL = 'koteshwarchary6@gmail.com';

const Foot = styled((props) => <Wrap component="footer" {...props} />)({
  paddingTop: '2rem',
  paddingBottom: '3rem'
});

export default function Footer() {
  return (
    <Foot>
      <Typography variant="body2" color="text.secondary" sx={{ fontSize: '0.85rem' }}>
        <Trans
          i18nKey="app.contribute"
          values={{ email: CONTACT_EMAIL }}
          components={{ mail: <Link href={`mailto:${CONTACT_EMAIL}`} /> }}
        />
      </Typography>
    </Foot>
  );
}
