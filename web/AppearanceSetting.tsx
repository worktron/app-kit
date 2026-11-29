import { ListItem, ListItemText, MenuItem, Select, useColorScheme } from '@mui/material';

/*
 * The Appearance row for an app's settings page, in the plain look, above the Text size row: "Same as the device",
 * "Light" or "Dark", in the same menu that reads as text, from the Appearance Studies page's option A with C
 * (https://share.worktron.com/1PwbGFBqkkuJ080O?v=1). The choice is MUI's mode, which its provider keeps in this
 * browser's storage (MODE_STORAGE_KEY in first-paint.js) and draws by the page's scheme mark, which the kit's themes key
 * dark to; the first frame's script reads the same storage, so the next load starts in the chosen mode. The page
 * changes as the menu closes.
 */

const CHOICES = [
  ['system', 'Same as the device'],
  ['light', 'Light'],
  ['dark', 'Dark'],
] as const;

type Mode = (typeof CHOICES)[number][0];

const isMode = (value: string): value is Mode => CHOICES.some(([mode]) => mode === value);

/** The Appearance row. Put it in a `List` under a theme from `lookTheme`, which can be told a mode. */
export function AppearanceSetting() {
  const { mode, setMode } = useColorScheme();
  return (
    <ListItem sx={{ flexWrap: 'wrap' }}>
      <ListItemText primary="Appearance" />
      <Select
        variant="standard"
        sx={{
          maxWidth: '100%',
          '& .MuiSelect-select': { whiteSpace: 'normal' },
          // The same tap height on a touch screen as the Text size row's menu (TextSizeSetting.tsx says how).
          '@media (pointer: coarse)': { '& .MuiSelect-select': { paddingTop: '13px', paddingBottom: '14px', marginTop: '-9px', marginBottom: '-9px' } },
        }}
        value={mode ?? 'system'}
        onChange={(event) => {
          const next = event.target.value;
          if (!isMode(next)) return;
          console.log(`[appearance] chose ${next}`);
          setMode(next);
        }}
        inputProps={{ 'aria-label': 'Appearance' }}
      >
        {CHOICES.map(([value, label]) => (
          <MenuItem key={value} value={value}>
            {label}
          </MenuItem>
        ))}
      </Select>
    </ListItem>
  );
}
