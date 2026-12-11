const SVG_NS = 'http://www.w3.org/2000/svg';

interface NodNodeSpec {
  readonly className: string;
  readonly cx: number;
  readonly stroke: string;
  readonly eyeTiltDeg: number;
  readonly arcPath: string;
}

const LETTER_PATHS: readonly {
  readonly d: string;
  readonly fillRule?: 'evenodd';
}[] = [
  {
    d: 'M12.5 34.6A2.6 2.6 0 0 1 15.1 32H22.9A2.6 2.6 0 0 1 25.5 34.6V35.2C28.8 33.1 32.8 32 37.2 32C50.2 32 60.5 41.4 60.5 54.5V81.4A2.6 2.6 0 0 1 57.9 84H50.1A2.6 2.6 0 0 1 47.5 81.4V55C47.5 48.8 42.6 44.5 36.5 44.5C30.4 44.5 25.5 48.8 25.5 55V81.4A2.6 2.6 0 0 1 22.9 84H15.1A2.6 2.6 0 0 1 12.5 81.4Z',
  },
  {
    d: 'M167.5 14.6A2.6 2.6 0 0 1 170.1 12H177.9A2.6 2.6 0 0 1 180.5 14.6V81.4A2.6 2.6 0 0 1 177.9 84H170.1A2.6 2.6 0 0 1 167.5 81.4V80.52A26 26 0 1 1 167.5 35.48ZM154.5 45A13 13 0 1 0 154.5 71A13 13 0 1 0 154.5 45Z',
    fillRule: 'evenodd',
  },
  {
    d: 'M191.5 34.6A2.6 2.6 0 0 1 194.1 32H201.9A2.6 2.6 0 0 1 204.5 34.6V35.2C207.8 33.1 211.8 32 216.2 32C229.2 32 239.5 41.4 239.5 54.5V81.4A2.6 2.6 0 0 1 236.9 84H229.1A2.6 2.6 0 0 1 226.5 81.4V55C226.5 48.8 221.6 44.5 215.5 44.5C209.4 44.5 204.5 48.8 204.5 55V81.4A2.6 2.6 0 0 1 201.9 84H194.1A2.6 2.6 0 0 1 191.5 81.4Z',
  },
  {
    d: 'M346.5 14.6A2.6 2.6 0 0 1 349.1 12H356.9A2.6 2.6 0 0 1 359.5 14.6V81.4A2.6 2.6 0 0 1 356.9 84H349.1A2.6 2.6 0 0 1 346.5 81.4V80.52A26 26 0 1 1 346.5 35.48ZM333.5 45A13 13 0 1 0 333.5 71A13 13 0 1 0 333.5 45Z',
    fillRule: 'evenodd',
  },
];

const NOD_NODES: readonly NodNodeSpec[] = [
  {
    className: 'hud-brand-node hud-brand-node--left',
    cx: 94.5,
    stroke: '#5B87F5',
    eyeTiltDeg: -14,
    arcPath: 'M99.0 25.8A32.5 32.5 0 0 1 120.1 38.0',
  },
  {
    className: 'hud-brand-node hud-brand-node--right',
    cx: 273.5,
    stroke: '#62C8A5',
    eyeTiltDeg: 14,
    arcPath: 'M247.9 38.0A32.5 32.5 0 0 1 269.0 25.8',
  },
];

function createSvgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string>,
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) {
    el.setAttribute(key, value);
  }
  return el;
}

export function createBrandWordmarkSvg(): SVGSVGElement {
  const svg = createSvgEl('svg', {
    viewBox: '0 0 372 96',
    width: '85',
    height: '22',
    role: 'img',
    'aria-label': 'nodnod',
    focusable: 'false',
    class: 'hud-brand-logo',
  });

  for (const letter of LETTER_PATHS) {
    const attrs: Record<string, string> = {
      d: letter.d,
      fill: 'currentColor',
    };
    if (letter.fillRule !== undefined) {
      attrs['fill-rule'] = letter.fillRule;
    }
    svg.appendChild(createSvgEl('path', attrs));
  }

  for (const node of NOD_NODES) {
    const group = createSvgEl('g', { class: node.className });
    group.appendChild(
      createSvgEl('path', {
        d: node.arcPath,
        fill: 'none',
        stroke: '#F3CF72',
        'stroke-width': '4.8',
        'stroke-linecap': 'round',
        class: 'hud-brand-arc',
      }),
    );
    group.appendChild(
      createSvgEl('circle', {
        cx: String(node.cx),
        cy: '58',
        r: '19.5',
        fill: '#FFFFFF',
        stroke: node.stroke,
        'stroke-width': '13',
      }),
    );

    const eyes = createSvgEl('g', {
      transform: `translate(${node.cx} 58) rotate(${node.eyeTiltDeg})`,
    });
    eyes.appendChild(
      createSvgEl('rect', {
        x: '-7.1',
        y: '-4.6',
        width: '4.6',
        height: '9.2',
        rx: '2.3',
        fill: 'currentColor',
      }),
    );
    eyes.appendChild(
      createSvgEl('rect', {
        x: '2.5',
        y: '-4.6',
        width: '4.6',
        height: '9.2',
        rx: '2.3',
        fill: 'currentColor',
      }),
    );

    group.appendChild(eyes);
    svg.appendChild(group);
  }

  return svg;
}
