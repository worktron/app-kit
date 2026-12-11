import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Box, Button, Checkbox, CircularProgress, CssBaseline, FormControlLabel, List, ListItem, ListItemButton, ListItemText, Radio, RadioGroup, Snackbar, Switch, TextField, Typography } from '@mui/material';
import { ThemeProvider } from '@mui/material/styles';
import { lookTheme } from '../..';

// A settings page in the plain look laid out as the interface rules' layout guideline asks, for reportLayout's browser
// test (web/e2e/layout.e2e.ts): headings with a hairline or space, everything in a section on its heading's edge, rows
// with a smaller word at their right end, MUI's clickable rows with their gutters off, a labeled checkbox and radios, a
// switch at a row's end, an outlined field with its label and hint, a list whose bullets hang in the margin, a quote, a
// centered empty state, a selected row, a snackbar, and a spinner that never stops. ?faults=mui adds the MUI pieces that
// break the layout in the plain look today: a switch with its label beside it and a clickable row with its gutters,
// which break the edge, and a filled field, shaded at rest.

const faults = new URLSearchParams(location.search).get('faults') === 'mui';

function Heading({ children, hairline = true }: { children: string; hairline?: boolean }) {
  return (
    <Typography variant="overline" component="h2" sx={{ display: 'block', mt: 3, pb: 1, borderBottom: hairline ? 1 : 0, borderColor: 'divider' }}>
      {children}
    </Typography>
  );
}

function Page() {
  const [summary, setSummary] = useState(true);
  const [sound, setSound] = useState(false);
  return (
    <Box component="main" sx={{ maxWidth: 460, px: 3, pt: 2.5, pb: 3 }}>
      <section>
        <Typography variant="h6" component="h1">
          Layout
        </Typography>
        <Typography color="textSecondary">Where each thing on this page starts</Typography>
      </section>
      <section>
        <Heading>Notifications</Heading>
        <List disablePadding>
          <ListItem sx={{ gap: 2 }}>
            <ListItemText primary="Morning summary" secondary="Sent at 8am with what changed overnight" />
            <Typography variant="body2" color="textSecondary">
              Daily
            </Typography>
          </ListItem>
          <ListItem secondaryAction={<Switch checked={sound} onChange={(event) => setSound(event.target.checked)} slotProps={{ input: { 'aria-label': 'Play a sound' } }} />}>
            <ListItemText primary="Play a sound" />
          </ListItem>
          <ListItemButton disableGutters data-row="inbox">
            <ListItemText primary="Open the inbox" />
          </ListItemButton>
          <ListItemButton disableGutters selected>
            <ListItemText primary="Chosen row" />
          </ListItemButton>
        </List>
        <FormControlLabel control={<Checkbox checked={summary} onChange={(event) => setSummary(event.target.checked)} />} label="Send a summary each morning" />
        <RadioGroup defaultValue="email">
          <FormControlLabel value="email" control={<Radio />} label="By email" />
          <FormControlLabel value="text" control={<Radio />} label="By text message" />
        </RadioGroup>
        <Button>Add a rule</Button>
      </section>
      <section>
        <Heading hairline={false}>Account</Heading>
        <TextField label="Display name" helperText="Shown to people you share with" fullWidth margin="dense" />
        <Box component="ul" sx={{ pl: 0, my: 1, listStylePosition: 'outside' }}>
          <li>Kept for 30 days</li>
          <li>Removed when you leave</li>
        </Box>
        <Box component="blockquote" sx={{ mx: 3 }}>
          A quote stands in from the edge on purpose.
        </Box>
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 2 }}>
          <Typography color="textSecondary">Nothing here yet</Typography>
        </Box>
        <CircularProgress size={16} aria-label="Loading" />
      </section>
      {faults && (
        <section data-faults="mui">
          <Heading>MUI as it comes</Heading>
          <FormControlLabel control={<Switch />} label="Labeled switch" />
          <List disablePadding>
            <ListItemButton>
              <ListItemText primary="Row with gutters" />
            </ListItemButton>
          </List>
          <TextField variant="filled" label="Filled field" fullWidth margin="dense" />
        </section>
      )}
      <Snackbar open message="Saved" />
    </Box>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider theme={lookTheme({ name: 'plain' })}>
      <CssBaseline />
      <Page />
    </ThemeProvider>
  </StrictMode>,
);
