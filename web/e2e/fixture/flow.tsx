import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Box, CssBaseline } from '@mui/material';
import { ThemeProvider } from '@mui/material/styles';
import { ReactFlow, useReactFlow, type Node, type Viewport } from '@xyflow/react';
import '@xyflow/react/base.css';
import { lookTheme } from '../..';
import { FlowScrollSwitch, useFlowScrolling, type FlowScrolling } from '../../flow-scrolling';

// A React Flow drawing on the kit's Trackpad or Mouse switch (web/flow-scrolling.tsx), for flow-scrolling.e2e.ts: a
// few boxes, the drawing's own Fit, − and + buttons with the switch beside them at the bottom right, as mosquito's
// Network tab draws them, and the drawing's place and zoom written to #viewport as the tests read them. It starts at
// the origin at zoom 1, so every move is a plain number. Follows the system's light or dark setting.

const theme = lookTheme({ name: 'plain' });

const nodes: Node[] = [
  { id: 'router', position: { x: 80, y: 60 }, data: { label: 'Router' } },
  { id: 'switch', position: { x: 80, y: 220 }, data: { label: 'Switch' } },
  { id: 'speaker', position: { x: 320, y: 220 }, data: { label: 'Kitchen speaker' } },
];
const edges = [
  { id: 'a', source: 'router', target: 'switch' },
  { id: 'b', source: 'switch', target: 'speaker' },
];

const ZOOM = { minZoom: 0.25, maxZoom: 3 };

function Controls({ scrolling }: { scrolling: FlowScrolling }) {
  const flow = useReactFlow();
  const button = {
    minWidth: 36,
    height: 32,
    px: 1.25,
    border: 0,
    borderLeft: '1px solid',
    borderColor: 'divider',
    bgcolor: 'transparent',
    color: 'text.primary',
    font: 'inherit',
    fontSize: 13,
    cursor: 'pointer',
    '&:first-of-type': { borderLeft: 0 },
  };
  return (
    <Box className="nopan" sx={{ position: 'absolute', right: 12, bottom: 12, zIndex: 5, display: 'flex', gap: 1 }}>
      <FlowScrollSwitch scrolling={scrolling} />
      <Box sx={{ display: 'flex', border: '1px solid', borderColor: 'divider', borderRadius: '10px', overflow: 'hidden', bgcolor: 'background.paper' }}>
        <Box component="button" type="button" sx={button} onClick={() => flow.fitView({ padding: 0.04 })}>
          Fit
        </Box>
        <Box component="button" type="button" aria-label="Zoom out" sx={button} onClick={() => flow.zoomOut()}>
          −
        </Box>
        <Box component="button" type="button" aria-label="Zoom in" sx={button} onClick={() => flow.zoomIn()}>
          +
        </Box>
      </Box>
    </Box>
  );
}

function Drawing() {
  const scrolling = useFlowScrolling(ZOOM);
  const [viewport, setViewport] = useState<Viewport>({ x: 0, y: 0, zoom: 1 });
  return (
    <Box sx={{ position: 'fixed', inset: 0, '--xy-background-color': 'var(--mui-palette-background-default)' }}>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        defaultViewport={{ x: 0, y: 0, zoom: 1 }}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable={false}
        zoomOnDoubleClick={false}
        // React Flow tells a two-finger move's first step only as its start, and its last only as its end.
        onMoveStart={(_, next) => setViewport(next)}
        onMove={(_, next) => setViewport(next)}
        onMoveEnd={(_, next) => setViewport(next)}
        proOptions={{ hideAttribution: true }}
        {...scrolling.props}
      >
        <Controls scrolling={scrolling} />
      </ReactFlow>
      <output id="viewport" data-x={viewport.x} data-y={viewport.y} data-zoom={viewport.zoom} hidden />
    </Box>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <Drawing />
    </ThemeProvider>
  </StrictMode>,
);
