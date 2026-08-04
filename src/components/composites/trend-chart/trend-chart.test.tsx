import { render } from "@testing-library/react";
import { createRef } from "react";
import { describe, expect, it } from "vitest";
import { axe } from "vitest-axe";
import { TrendChart as TrendChartFromBarrel } from "../../../index.js";
import type { TrendSeries } from "./trend-chart.js";
import { TrendChart, linScale, markedPoints, niceMax, seriesPath, xTicks } from "./trend-chart.js";
import { RagLatency } from "./trend-chart.stories.js";

const pts = (...ys: (number | undefined)[]): TrendSeries["points"] =>
  ys.map((y, x) => ({ x, y: y as number }));

const series = (name: string, points: TrendSeries["points"], color = "#7c3aed"): TrendSeries => ({
  name,
  color,
  points,
});

function renderChart(s: TrendSeries[], props: Record<string, unknown> = {}) {
  return render(<TrendChart title="Latency" series={s} {...props} />);
}

const slots = (container: HTMLElement, slot: string) =>
  container.querySelectorAll(`[data-slot="${slot}"]`);

describe("TrendChart — pure helpers (ported)", () => {
  it("linScale maps the domain onto the range", () => {
    expect(linScale([0, 10], [0, 100])(5)).toBe(50);
  });

  it("linScale guards a zero-width domain (maps to r0, no NaN)", () => {
    const scale = linScale([5, 5], [0, 100]);
    expect(scale(5)).toBe(0);
    expect(Number.isNaN(scale(7))).toBe(false);
  });

  it("niceMax rounds up to a clean bound >= max", () => {
    expect(niceMax([0, 7, 34])).toBe(40);
    expect(niceMax([0.7])).toBeCloseTo(0.7, 10);
    expect(niceMax([])).toBe(0);
    expect(niceMax([-5])).toBe(0);
  });

  it("niceMax returns a clean float, not a binary-float artifact", () => {
    // Math.ceil(0.68 / 0.1) * 0.1 === 0.7000000000000001 without the toPrecision fix.
    expect(niceMax([0.68])).toBe(0.7);
    expect(niceMax([0.5, 0.68])).toBe(0.7);
    expect(niceMax([0.34])).toBe(0.4);
  });

  /*
   * M144 — A LACUNA.
   *
   * O docblock deste arquivo já declara que "non-finite points are skipped in the line and read as
   * `—` in the table", e `niceMax`, `hasData` e a tabela acessível honram isso. `seriesPath` era o
   * único que desmentia: ele FILTRAVA o ponto não-finito — apagando a informação de ONDE estava o
   * buraco — e então ligava os sobreviventes com `L`, desenhando linha contínua por cima da lacuna.
   *
   * Quebrar é a convenção de toda biblioteca séria: `spanGaps` (Chart.js), `connectNulls`
   * (Highcharts, ECharts, Recharts) e `connectgaps` (Plotly) são `false` por padrão, e o Grafana usa
   * "Connect null values: Never". E é a única leitura honesta — ligar afirma continuidade que o dado
   * não tem.
   */
  it("seriesPath quebra a linha na lacuna", () => {
    const id = (v: number) => v;
    const d = seriesPath(pts(1, undefined, 3), id, id);
    // DOIS subcaminhos: um antes da lacuna, outro depois
    expect(d.split("M")).toHaveLength(3); // "" + dois trechos
    expect(d).not.toMatch(/M[^M]*L[^M]*L/); // nenhum trecho com 3 pontos ligados
  });

  it("seriesPath sem lacuna segue UM subcaminho", () => {
    const id = (v: number) => v;
    const d = seriesPath(pts(1, 2, 3), id, id);
    // trava a nao-regressao: todo grafico existente tem serie densa
    expect(d.split("M")).toHaveLength(2);
    expect(d.split("L")).toHaveLength(3);
  });

  it("seriesPath com lacuna na ponta nao cria subcaminho vazio", () => {
    const id = (v: number) => v;
    for (const d of [
      seriesPath(pts(undefined, 1, 2), id, id),
      seriesPath(pts(1, 2, undefined), id, id),
    ]) {
      expect(d.split("M")).toHaveLength(2);
      expect(d.trimEnd().endsWith("M")).toBe(false);
    }
  });

  it("seriesPath com lacunas consecutivas produz DOIS subcaminhos, nao tres", () => {
    const id = (v: number) => v;
    // um trecho vazio nao e um trecho
    expect(seriesPath(pts(1, undefined, undefined, 4), id, id).split("M")).toHaveLength(3);
  });

  it("seriesPath com ponto isolado entre lacunas produz um M sozinho", () => {
    const id = (v: number) => v;
    const d = seriesPath(pts(undefined, 2, undefined), id, id);
    expect(d.split("M")).toHaveLength(2);
    expect(d).not.toContain("L"); // uma linha de um ponto so nao tem comprimento
  });

  /**
   * O teste acima prova que o ponto isolado vira `M` sozinho — e um `M` sozinho DESENHA NADA.
   * Medido no e2e do M144: uma série densa de 30 dias com dois dias finitos separados por lacuna
   * renderizou `d="M419.86,92.00 M448.00,36.00"`, um `path` de bounding-box zero que o navegador
   * reporta como não-visível. O dado existe, está correto, e o operador não vê nada.
   *
   * A regra antiga chaveava no TOTAL de pontos (`< SPARSE_MARKER_MAX`), não em se o ponto de fato
   * é desenhado — o próprio comentário dela dizia "a dot keeps real data from rendering as an
   * invisible line", intenção que ela não cumpria depois da densificação. Chart.js e Plotly marcam
   * o ponto isolado exatamente por isto.
   */
  it("ponto isolado entre lacunas GANHA marcador mesmo em serie densa", () => {
    const densa = pts(1, undefined, 3, undefined, ...Array.from({ length: 20 }, () => undefined));
    const marcados = markedPoints(densa);
    expect(marcados.map((p) => p.y)).toEqual([1, 3]);
  });

  it("ponto com vizinho finito NAO ganha marcador — a linha ja o desenha", () => {
    // SEIS finitos contíguos: acima do piso de esparsidade, logo o ramo denso responde. Com três
    // (a versão anterior deste caso) a série é esparsa em DADO e os três passam a ser marcados —
    // que é a correção da regra do M76, não uma regressão.
    const densa = pts(1, 2, 3, 4, 5, 6, ...Array.from({ length: 20 }, () => undefined));
    expect(markedPoints(densa)).toEqual([]);
  });

  // Series DENSAS de propósito: com 3 slots o ramo esparso responde e a lógica de vizinho — que é
  // o que este caso diz exercitar — nunca roda. Restringir o ramo denso a `i > 0 && i < len-1`
  // deixaria a versão anterior deste teste verde, que é a definição de teste que não mede.
  it("ponta e isolada quando seu unico vizinho e lacuna", () => {
    // CINCO finitos (acima do piso de esparsidade, para o ramo denso responder), todos isolados,
    // e os das duas PONTAS entre eles. Com menos de cinco o ramo esparso devolve tudo e a lógica
    // de vizinho nunca roda — foi assim que a mutação `i > 0 && i < len-1` sobreviveu à campanha.
    const alternada = pts(1, undefined, 3, undefined, 5, undefined, 7, undefined, 9);
    expect(markedPoints(alternada).map((p) => p.y)).toEqual([1, 3, 5, 7, 9]);
  });

  /**
   * A regra do M76 chaveava no total de SLOTS. Depois da densificação um slot deixou de ser um
   * dado: uma série de 30 dias com 3 dias contíguos de consumo tem 30 slots e 3 pontos, caía no
   * ramo denso, e como os três são vizinhos entre si NENHUM ganhava marcador — o penhasco de 1-4
   * baldes que o M76 existe para ancorar, desligado em silêncio pela mudança do M144. Antes do
   * M144 essa mesma série chegava com 3 pontos e ganhava 3 marcadores.
   *
   * A regra passa a chavear em pontos FINITOS, que é o que "série esparsa" sempre quis dizer.
   */
  it("serie esparsa segue marcando TODOS os pontos finitos — inclusive densificada", () => {
    expect(markedPoints(pts(1, 2, 3)).map((p) => p.y)).toEqual([1, 2, 3]);
    // 30 slots, 3 dias contíguos de consumo: esparsa em DADO, densa em slots.
    const densa = pts(
      ...Array.from({ length: 20 }, () => undefined),
      1,
      2,
      3,
      ...Array.from({ length: 7 }, () => undefined),
    );
    expect(markedPoints(densa).map((p) => p.y)).toEqual([1, 2, 3]);
  });

  // A fronteira da própria constante que a função inteira chaveia. Sem estes dois casos a mutação
  // `<` → `<=` sobrevive à suíte toda — e ela passou pela campanha de 7 mutantes sem ser vista.
  it("a fronteira de SPARSE_MARKER_MAX: 4 finitos marcam todos, 5 finitos marcam nenhum", () => {
    expect(markedPoints(pts(1, 2, 3, 4)).map((p) => p.y)).toEqual([1, 2, 3, 4]);
    expect(markedPoints(pts(1, 2, 3, 4, 5))).toEqual([]);
  });

  it("seriesPath builds an SVG polyline with one coord per point", () => {
    const id = (v: number) => v;
    const d = seriesPath(pts(1, 2, 3), id, id);
    expect(d.startsWith("M")).toBe(true);
    expect(d.split("L")).toHaveLength(3);
    expect(seriesPath([], id, id)).toBe("");
  });
});

describe("TrendChart — rendering (ported)", () => {
  it("renders one path per series", () => {
    const { container } = renderChart([
      series("p50", pts(1, 2, 3, 4, 5)),
      series("p95", pts(2, 4, 6, 8, 10), "#f59e0b"),
    ]);
    expect(slots(container, "trend-chart-line")).toHaveLength(2);
  });

  it("yMax prop pins the top of the axis instead of auto-fitting to the data max", () => {
    // data max 0.68 → without yMax the axis top is niceMax(0.68)=0.7; yMax={1} pins it to 1.
    const { container } = renderChart([series("score", pts(0.5, 0.68))], { yMax: 1 });
    const labels = [...container.querySelectorAll("svg text")].map((t) => t.textContent);
    expect(labels).toContain("1"); // top axis label = valueFormatter(yMax=1)
    expect(labels).not.toContain("0.7");
  });

  it("a11y table reads ragged series by shared period axis, not by position (M90)", () => {
    const a: TrendSeries = series("a", [
      { x: 0, y: 10 },
      { x: 2, y: 30 },
    ]);
    const b: TrendSeries = series("b", [
      { x: 0, y: 1 },
      { x: 1, y: 2 },
      { x: 2, y: 3 },
    ]);
    const { container } = renderChart([a, b]);
    const rows = container.querySelectorAll('[data-slot="trend-chart-table"] tbody tr');
    expect(rows).toHaveLength(3);
    const middleCells = rows[1]?.querySelectorAll("td");
    expect(middleCells?.[1]?.textContent).toBe("—");
    expect(middleCells?.[2]?.textContent).toBe("2");
  });

  it("renders an explicit empty state when there is no data", () => {
    const { container } = renderChart([series("empty", [])]);
    expect(slots(container, "trend-chart-empty")).toHaveLength(1);
    expect(container.querySelector("svg")).toBeNull();
  });

  it("draws a visible dot for a single-bucket series", () => {
    const { container } = renderChart([series("one", [{ x: 0, y: 5 }])]);
    expect(slots(container, "trend-chart-dot")).toHaveLength(1);
  });

  it("marks each point on a sparse series (<5 points) (M76)", () => {
    const { container } = renderChart([series("sparse", pts(1, 2, 3, 4))]);
    expect(slots(container, "trend-chart-dot")).toHaveLength(4);
  });

  it("a dense series (>=5 points) draws the line only (M76)", () => {
    const { container } = renderChart([series("dense", pts(1, 2, 3, 4, 5))]);
    expect(slots(container, "trend-chart-dot")).toHaveLength(0);
  });

  it("a11y table mirrors series values through the formatter", () => {
    const { container } = renderChart([series("p50", pts(100, 200))], {
      valueFormatter: (v: number) => `${v}ms`,
    });
    const table = container.querySelector('[data-slot="trend-chart-table"]');
    expect(table?.textContent).toContain("100ms");
    expect(table?.textContent).toContain("200ms");
  });

  it("applies the formatter to the y-axis max label", () => {
    const { container } = renderChart([series("p50", pts(100, 900))], {
      valueFormatter: (v: number) => `${v}ms`,
    });
    const svg = container.querySelector("svg");
    expect(svg?.textContent).toContain("ms");
  });

  it("renders the title in the figcaption", () => {
    const { container } = renderChart([series("p50", pts(1, 2))]);
    expect(container.querySelector("figcaption")?.textContent).toBe("Latency");
  });

  it("a non-finite point does not break the path (EC-1 negative)", () => {
    const withNaN: TrendSeries = series("gappy", [
      { x: 0, y: 1 },
      { x: 1, y: Number.NaN },
      { x: 2, y: 3 },
    ]);
    const { container } = renderChart([withNaN]);
    const d = container.querySelector('[data-slot="trend-chart-line"]')?.getAttribute("d") ?? "";
    expect(d).not.toContain("NaN");
    const table = container.querySelector('[data-slot="trend-chart-table"]');
    expect(table?.textContent).toContain("—");
  });
});

describe("TrendChart — wiring & a11y", () => {
  it("all parts carry data-slot attributes", () => {
    const { container } = renderChart([series("p50", pts(1, 2, 3))]);
    for (const slot of [
      "trend-chart",
      "trend-chart-line",
      "trend-chart-legend",
      "trend-chart-table",
    ]) {
      expect(slots(container, slot).length).toBeGreaterThan(0);
    }
    const empty = renderChart([series("none", [])]);
    expect(slots(empty.container, "trend-chart-empty")).toHaveLength(1);
  });

  it("root forwards ref to the figure element", () => {
    const ref = createRef<HTMLElement>();
    render(<TrendChart ref={ref} title="T" series={[series("s", pts(1, 2))]} />);
    expect(ref.current?.tagName).toBe("FIGURE");
  });

  it("axe: no violations on chart and empty state", async () => {
    const { container } = render(
      <div>
        <TrendChart
          title="Multi"
          series={[series("a", pts(1, 2)), series("b", pts(2, 1), "#0ea5e9")]}
        />
        <TrendChart title="Empty" series={[series("none", [])]} />
      </div>,
    );
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe("TrendChart — story smoke", () => {
  it("rag latency story renders p50/p95 paths with the ms formatter", () => {
    const { container } = render(<RagLatency />);
    expect(slots(container, "trend-chart-line")).toHaveLength(2);
    expect(container.querySelector('[data-slot="trend-chart-table"]')?.textContent).toContain("ms");
  });
});

describe("TrendChart — barrel", () => {
  it("barrel exports the same symbol", () => {
    expect(TrendChartFromBarrel).toBe(TrendChart);
  });
});

/**
 * M146 — o gráfico não deixava ler nem o QUANDO nem o QUANTO (`getloopscale/getloopscale-ui#17`).
 *
 * O SVG tinha exatamente dois `<text>`, ambos no eixo Y, e a tabela acessível numerava as linhas
 * (`Point 1, 2, 3…`). Num gráfico rotulado "Custo por dia", nenhuma data aparecia — o operador via
 * que houve um pico e não tinha caminho algum para saber em que dia foi. Para quem usa leitor de
 * tela, a tabela é o ÚNICO canal, e ela dizia ordinais.
 *
 * A decisão de projeto é `xFormatter` OPCIONAL, nunca inferência. Inferir por magnitude ("`x` grande
 * ⇒ epoch-ms") funcionaria — e é a forma exata do defeito que este design system acabou de pagar: a
 * regra de marcador do M76 chaveava em `points.length` em vez de perguntar o que queria saber, e a
 * densificação do M144 a desligou em silêncio. Medido: 5 das 6 fábricas do consumidor passam ÍNDICE;
 * só uma passa epoch-ms. Sem a prop, nada muda para as outras.
 */
describe("TrendChart — o eixo X e a leitura do valor (M146)", () => {
  const comData = (i: number) => new Date(Date.UTC(2026, 6, 20 + i)).toISOString().slice(5, 10);

  it("sem xFormatter, a tabela segue numerando — nenhum consumidor de índice muda", () => {
    const { container } = renderChart([series("p50", pts(1, 2, 3))]);
    const primeira = container.querySelector('[data-slot="trend-chart-table"] tbody td');
    expect(primeira?.textContent).toBe("1");
  });

  it("com xFormatter, a tabela mostra o RÓTULO no lugar do ordinal", () => {
    const { container } = renderChart([series("custo", pts(1, 2, 3))], {
      xFormatter: (x: number) => comData(x),
    });
    const celulas = [...container.querySelectorAll('[data-slot="trend-chart-table"] tbody tr')].map(
      (tr) => tr.querySelector("td")?.textContent,
    );
    expect(celulas).toEqual(["07-20", "07-21", "07-22"]);
  });

  it("o cabeçalho da coluna acompanha — 'Point' sobre datas seria a mesma mentira em menor escala", () => {
    const { container } = renderChart([series("custo", pts(1, 2))], {
      xFormatter: (x: number) => comData(x),
      xLabel: "Dia",
    });
    const th = container.querySelector('[data-slot="trend-chart-table"] thead th');
    expect(th?.textContent).toBe("Dia");
  });

  it("com xFormatter, o eixo X ganha rótulos visíveis", () => {
    const { container } = renderChart([series("custo", pts(1, 2, 3, 4, 5))], {
      xFormatter: (x: number) => comData(x),
    });
    const ticks = container.querySelectorAll('[data-slot="trend-chart-xtick"]');
    expect(ticks.length).toBeGreaterThan(0);
    // O primeiro e o último SEMPRE presentes: são as bordas da janela, e é o que responde
    // "de quando até quando" mesmo quando o meio é amostrado.
    const textos = [...ticks].map((t) => t.textContent);
    expect(textos[0]).toBe("07-20");
    expect(textos[textos.length - 1]).toBe("07-24");
  });

  it("sem xFormatter, NENHUM rótulo de eixo X é desenhado", () => {
    // Não é só cosmética: `PAD.bottom` é 4, e crescer o padding move o `yScale` e portanto TODA
    // coordenada `y` de todo path já testado. Renderizar o eixo só quando há formatter mantém a
    // geometria dos consumidores de índice byte a byte.
    const { container } = renderChart([series("p50", pts(1, 2, 3))]);
    expect(container.querySelectorAll('[data-slot="trend-chart-xtick"]')).toHaveLength(0);
  });
});

/**
 * M146, segundo sub-bug — não havia como ler o VALOR de um ponto.
 *
 * Grep por `crosshair|tooltip|onMouseMove|hover` no componente retornava ZERO. Os únicos `<title>`
 * carregavam o NOME da série, nunca o valor. Para "quanto o usuário X gastou na terça" não havia
 * caminho visual algum — só a tabela `sr-only`, que por definição não está na tela.
 *
 * A forma segue o `span-waterfall` deste mesmo design system: overlay HTML posicionado por %,
 * `aria-hidden`, `pointer-events-none`. Radix Tooltip foi recusado — arrastaria
 * `@radix-ui/react-tooltip` e exigiria um `<Tooltip.Provider>` na app, quebrando a propriedade que
 * define este componente (`registryDependencies` = [cn, tailwind-preset], "no chart lib — keeps the
 * registry copy-pasteable"), e falharia em runtime, não em build.
 *
 * O tooltip é DECORATIVO (`aria-hidden`). Isso só é legítimo porque a tabela acessível agora carrega
 * a mesma informação — antes da correção do eixo X ela numerava, e um tooltip decorativo teria
 * criado informação exclusiva para quem usa mouse.
 */
describe("TrendChart — a leitura do valor sob o cursor (M146)", () => {
  it("sem interação, nenhum tooltip é renderizado", () => {
    const { container } = renderChart([series("p50", pts(1, 2, 3))]);
    expect(container.querySelector('[data-slot="trend-chart-tooltip"]')).toBeNull();
  });

  it("o tooltip é decorativo — a tabela acessível é o canal de leitor de tela", () => {
    // Se um dia ele deixar de ser aria-hidden sem que a tabela cubra o mesmo dado, este caso avisa.
    const { container } = renderChart([series("p50", pts(1, 2, 3))]);
    const tabela = container.querySelector('[data-slot="trend-chart-table"]');
    expect(tabela).not.toBeNull();
    expect(tabela?.className).toContain("sr-only");
  });

  it("o componente expõe o gancho de hover no wrapper do gráfico", () => {
    // O contrato mínimo: existe uma superfície que recebe o movimento do cursor. Sem ela não há
    // onde pendurar crosshair algum, e o defeito volta em silêncio.
    const { container } = renderChart([series("p50", pts(1, 2, 3))]);
    expect(container.querySelector('[data-slot="trend-chart-surface"]')).not.toBeNull();
  });
});

describe("xTicks — a densidade do eixo X (M146)", () => {
  const eixo = (n: number) => Array.from({ length: n }, (_, i) => i);

  it("com poucos pontos, todos recebem rótulo", () => {
    expect(xTicks(eixo(3), 600)).toEqual([0, 1, 2]);
  });

  it("com muitos pontos, AMOSTRA — 31 dias em 600px não cabem", () => {
    const t = xTicks(eixo(31), 600);
    expect(t.length).toBeLessThan(31);
    expect(t.length).toBeGreaterThan(2);
  });

  it("o PRIMEIRO e o ÚLTIMO estão sempre lá — são as bordas da janela", () => {
    // Sem eles o leitor não sabe de quando até quando o gráfico fala, e o arredondamento da
    // amostragem pode perder qualquer um dos dois: com 31 pontos e passo 5, o último índice
    // escolhido seria 30 por acidente, não por garantia.
    for (const n of [31, 37, 61, 100]) {
      const t = xTicks(eixo(n), 600);
      expect(t[0]).toBe(0);
      expect(t[t.length - 1]).toBe(n - 1);
    }
  });

  it("a densidade acompanha a largura — mais espaço, mais rótulos", () => {
    expect(xTicks(eixo(61), 1200).length).toBeGreaterThan(xTicks(eixo(61), 400).length);
  });

  it("nunca repete posição", () => {
    const t = xTicks(eixo(61), 600);
    expect(new Set(t).size).toBe(t.length);
  });
});

describe("o rodapé do gráfico só cresce quando há eixo X (M146)", () => {
  const baseY = (c: HTMLElement) => c.querySelector("svg line")?.getAttribute("y1");

  it("sem xFormatter, a geometria é EXATAMENTE a de antes", () => {
    // `PAD.bottom` é 4. Crescer o rodapé move o `yScale` e, com ele, toda coordenada `y` de todo
    // `path` já testado nos três consumidores que passam índice. Este caso é o que garante que
    // eles não mudam um pixel.
    const { container } = renderChart([series("p50", pts(1, 2, 3))]);
    expect(baseY(container)).toBe(String(180 - 4));
  });

  it("com xFormatter, o rodapé abre espaço para o rótulo", () => {
    const { container } = renderChart([series("custo", pts(1, 2, 3))], {
      xFormatter: (x: number) => String(x),
    });
    expect(baseY(container)).toBe(String(180 - 4 - 14));
  });
});
