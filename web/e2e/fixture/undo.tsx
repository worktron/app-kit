import { StrictMode, useCallback, useEffect, useState, type MouseEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { Box, Button, CssBaseline, List, ListItem, ListItemText, Typography } from '@mui/material';
import { ThemeProvider } from '@mui/material/styles';
import { lookTheme, request, UndoRow, type UndoLineAct } from '../..';

// A grocery list on the kit's undo piece, as an app draws one: Remove soft-removes a task on the fixture's server and
// leaves the kit's line in its slot, at its height; the list route sends each removed task's open act, so a reload
// draws the line again. ?list=<id> names the person, kept in a cookie the server reads, so each test has its own list;
// ?keep=brief removes with a kind the server keeps two seconds.

const search = new URLSearchParams(location.search);
document.cookie = `undo-list=${encodeURIComponent(search.get('list') ?? 'someone')}; path=/`;
const briefly = search.get('keep') === 'brief';

type Task = { id: string; title: string; removed: UndoLineAct | null };
type Removal = { act: UndoLineAct; pending: Promise<unknown>; height: number; takeFocus: boolean };

function Groceries() {
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [removals, setRemovals] = useState<Record<string, Removal>>({});
  const load = useCallback(async () => {
    const answer = (await request('/api/undo-fixture/tasks')) as { tasks: Task[] };
    setTasks(answer.tasks);
    setRemovals({});
  }, []);
  useEffect(() => void load(), [load]);

  const remove = (task: Task) => (event: MouseEvent<HTMLButtonElement>) => {
    const row = event.currentTarget.closest('li')!;
    const act: UndoLineAct = { id: crypto.randomUUID(), words: `Removed ${task.title}.` };
    const pending = request(`/api/undo-fixture/tasks/${task.id}`, { method: 'DELETE', body: JSON.stringify({ act: act.id, briefly }) }).then((recorded) => {
      setRemovals((now) => (now[task.id] ? { ...now, [task.id]: { ...now[task.id]!, act: recorded as UndoLineAct } } : now));
    });
    setRemovals((now) => ({ ...now, [task.id]: { act, pending, height: row.offsetHeight, takeFocus: row.contains(document.activeElement) } }));
  };

  if (!tasks) return null;
  return (
    <Box component="main" sx={{ maxWidth: 460, mx: 'auto', px: 3, pt: 2.5, pb: 3 }}>
      <Typography variant="h6" component="h1">
        Groceries
      </Typography>
      <List disablePadding sx={{ borderTop: 1, borderColor: 'divider', mt: 1.5 }}>
        {tasks.map((task) => {
          const removal = removals[task.id];
          if (removal) return <UndoRow key={task.id} act={removal.act} pending={removal.pending} height={removal.height} takeFocus={removal.takeFocus} onUndone={() => void load()} />;
          if (task.removed) return <UndoRow key={task.id} act={task.removed} onUndone={() => void load()} />;
          return (
            <ListItem key={task.id}>
              <ListItemText primary={task.title} />
              <Button color="error" aria-label={`Remove ${task.title}`} onClick={remove(task)}>
                Remove
              </Button>
            </ListItem>
          );
        })}
      </List>
    </Box>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider theme={lookTheme({ name: 'plain' })}>
      <CssBaseline />
      <Groceries />
    </ThemeProvider>
  </StrictMode>,
);
