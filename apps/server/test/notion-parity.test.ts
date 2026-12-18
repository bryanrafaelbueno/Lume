import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BuiltApp, buildApp } from "../src/app";

let built: BuiltApp;

async function register(email: string) {
  const response = await built.app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: { email, name: "Notion Parity User", password: "StrongPassword123" },
  });
  expect(response.statusCode, response.body).toBe(201);
  const body = response.json() as { csrfToken: string; user: { id: string } };
  const setCookie = response.headers["set-cookie"];
  const cookie = (Array.isArray(setCookie) ? setCookie[0]! : String(setCookie)).split(";")[0]!;
  return { cookie, csrf: body.csrfToken, userId: body.user.id };
}

beforeAll(async () => {
  built = await buildApp({ config: { nodeEnv: "test", allowPrivateWebhooks: true }, memoryDb: true });
});
afterAll(async () => {
  await built.close();
});

describe("Notion dashboard parity - formulas, bars, statuses, relations, rollups, chart and buttons", () => {
  it("replicates the study dashboard workflow end to end", async () => {
    const session = await register(`notion-parity-${Date.now()}@example.com`);
    const headers = { cookie: session.cookie, "x-csrf-token": session.csrf };
    const ws = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers,
      payload: { name: "ENEM Dashboard" },
    });
    expect(ws.statusCode, ws.body).toBe(201);
    const workspaceId = (ws.json() as { workspace: { id: string } }).workspace.id;

    const createDatabase = async (name: string, properties: Array<Record<string, unknown>>) => {
      const created = await built.app.inject({
        method: "POST",
        url: `/api/workspaces/${workspaceId}/databases`,
        headers,
        payload: { name, properties },
      });
      expect(created.statusCode, created.body).toBe(201);
      const body = created.json() as {
        database: {
          database: { id: string };
          dataSources: Array<{
            id: string;
            properties: Array<{ id: string; name: string; type: string; config: Record<string, unknown> }>;
          }>;
        };
      };
      const source = body.database.dataSources[0]!;
      return { databaseId: body.database.database.id, dataSourceId: source.id, properties: source.properties };
    };

    const addProperty = async (
      dataSourceId: string,
      name: string,
      type: string,
      config: Record<string, unknown>,
      expectedStatus = 201,
    ) => {
      const response = await built.app.inject({
        method: "POST",
        url: `/api/data-sources/${dataSourceId}/properties`,
        headers,
        payload: { name, type, config },
      });
      expect(response.statusCode, response.body).toBe(expectedStatus);
      if (expectedStatus !== 201) return null;
      return (
        response.json() as { property: { id: string; name: string; type: string; config: Record<string, unknown> } }
      ).property;
    };

    const addRecord = async (dataSourceId: string, properties: Record<string, unknown>) => {
      const response = await built.app.inject({
        method: "POST",
        url: `/api/data-sources/${dataSourceId}/records`,
        headers,
        payload: { properties },
      });
      expect(response.statusCode, response.body).toBe(201);
      return (response.json() as { record: { id: string } }).record.id;
    };

    const queryRecords = async (dataSourceId: string) => {
      const response = await built.app.inject({
        method: "GET",
        url: `/api/data-sources/${dataSourceId}/records?limit=100`,
        headers: { cookie: session.cookie },
      });
      expect(response.statusCode, response.body).toBe(200);
      return response.json() as {
        records: Array<{ id: string; properties: Record<string, unknown> }>;
        schema: { properties: Array<{ name: string; type: string; config: Record<string, unknown> }> };
      };
    };

    // QUESTÕES database with colored status options, button properties and a percent progress bar.
    const questoes = await createDatabase("QUESTÕES", [{ name: "Matérias", type: "title" }]);
    const questoesQtd = (await addProperty(questoes.dataSourceId, "Questões", "number", {}))!;
    const questoesMeta = (await addProperty(questoes.dataSourceId, "Meta", "number", {}))!;
    const questoesStatus = (await addProperty(questoes.dataSourceId, "Status", "status", {
      options: [
        { value: "Não Iniciou", color: "red" },
        { value: "Em Progresso", color: "blue" },
        { value: "Atingiu a Meta", color: "green" },
      ],
      defaultOption: "Não Iniciou",
    }))!;
    const addButton = (await addProperty(questoes.dataSourceId, "Add", "button", {
      action: "increment",
      targetProperty: "Questões",
      step: 1,
      label: "+1",
    }))!;
    const subtractButton = (await addProperty(questoes.dataSourceId, "Subtrair", "button", {
      action: "decrement",
      targetProperty: "Questões",
      step: 1,
      label: "-1",
    }))!;
    const resetButton = (await addProperty(questoes.dataSourceId, "Reset", "button", {
      action: "reset",
      targetProperty: "Questões",
      label: "Reset",
    }))!;
    const barraQuestoes = (await addProperty(questoes.dataSourceId, "Barra de Status", "formula", {
      expression: 'prop("Questões") / prop("Meta")',
      display: "progress",
      numberFormat: "percent",
      precision: 0,
      maxValue: 1,
      showValue: true,
      color: "green",
    }))!;
    expect(addButton.config).toMatchObject({ action: "increment", targetProperty: "Questões", step: 1, label: "+1" });
    expect(questoesStatus.config).toMatchObject({ defaultOption: "Não Iniciou" });
    expect(questoesMeta.id).toBeTruthy();
    expect(questoesQtd.id).toBeTruthy();
    expect(barraQuestoes.config).toMatchObject({
      display: "progress",
      numberFormat: "percent",
      maxValue: 1,
      showValue: true,
      color: "green",
    });

    // Server validates formula bar configuration.
    for (const invalid of [
      { expression: 'prop("Questões")', display: "progress", maxValue: -1 },
      { expression: 'prop("Questões")', precision: 99 },
      { expression: 'prop("Questões")', display: "progress", color: "neon" },
      { expression: 'prop("Questões")', display: "bogus" },
    ]) {
      await addProperty(questoes.dataSourceId, `Invalid ${Math.random()}`, "formula", invalid, 400);
    }

    const mathRecord = await addRecord(questoes.dataSourceId, {
      Matérias: "Matemática",
      Questões: 10,
      Meta: 20,
      Status: "Em Progresso",
    });
    const chemistryRecord = await addRecord(questoes.dataSourceId, {
      Matérias: "Química",
      Questões: 0,
      Meta: 8,
      Status: "Não Iniciou",
    });
    const physicsRecord = await addRecord(questoes.dataSourceId, { Matérias: "Física", Questões: 0, Meta: 8 });
    let questoesRows = await queryRecords(questoes.dataSourceId);
    expect(questoesRows.records.find((row) => row.id === physicsRecord)?.properties.Status).toBe("Não Iniciou");
    expect(questoesRows.records.find((row) => row.id === mathRecord)?.properties["Barra de Status"]).toBe(0.5);
    expect(questoesRows.records.find((row) => row.id === chemistryRecord)?.properties["Barra de Status"]).toBe(0);
    expect(questoesRows.schema.properties.find((property) => property.name === "Status")?.config.options).toEqual([
      { value: "Não Iniciou", color: "red" },
      { value: "Em Progresso", color: "blue" },
      { value: "Atingiu a Meta", color: "green" },
    ]);

    const press = async (recordId: string, propertyId: string) => {
      const response = await built.app.inject({
        method: "POST",
        url: `/api/records/${recordId}/buttons/${propertyId}`,
        headers,
        payload: {},
      });
      expect(response.statusCode, response.body).toBe(200);
      return response.json() as {
        record: { properties: Record<string, unknown> };
        properties: Record<string, unknown>;
      };
    };
    let pressed = await press(mathRecord, addButton.id);
    expect(pressed.properties.Questões).toBe(11);
    expect(pressed.properties["Barra de Status"]).toBeCloseTo(0.55);
    pressed = await press(mathRecord, subtractButton.id);
    expect(pressed.properties.Questões).toBe(10);
    pressed = await press(chemistryRecord, addButton.id);
    expect(pressed.properties.Questões).toBe(1);
    await press(chemistryRecord, resetButton.id);
    questoesRows = await queryRecords(questoes.dataSourceId);
    expect(questoesRows.records.find((row) => row.id === chemistryRecord)?.properties.Questões).toBe(0);

    // QUESTÕES ERRADAS with relation, rollup using property IDs and .first() formula.
    const erradas = await createDatabase("QUESTÕES ERRADAS", [{ name: "Matérias", type: "title" }]);
    const erradasQtd = (await addProperty(erradas.dataSourceId, "Questões", "number", {}))!;
    const relQuestoes = (await addProperty(erradas.dataSourceId, "🗓️ QUESTÕES", "relation", {
      dataSourceId: questoes.dataSourceId,
      type: "single_property",
    }))!;
    const feitasRollup = (await addProperty(erradas.dataSourceId, "Feitas", "rollup", {
      relationPropertyId: relQuestoes.id,
      targetPropertyId: questoesQtd.id,
      function: "show_original",
    }))!;
    const taxaAcertos = (await addProperty(erradas.dataSourceId, "Taxa de Acertos", "formula", {
      expression: '((prop("Feitas").first() - prop("Questões")) / prop("Feitas").first())',
      display: "progress",
      numberFormat: "percent",
      precision: 0,
      maxValue: 1,
      showValue: true,
      color: "green",
    }))!;
    expect(feitasRollup.type).toBe("rollup");
    expect(taxaAcertos.type).toBe("formula");
    expect(erradasQtd.id).toBeTruthy();
    const wrongRecord = await addRecord(erradas.dataSourceId, {
      Matérias: "Matemática",
      Questões: 4,
      "🗓️ QUESTÕES": [mathRecord],
    });
    let erradasRows = await queryRecords(erradas.dataSourceId);
    expect(erradasRows.records[0]?.properties.Feitas).toEqual([10]);
    expect(erradasRows.records[0]?.properties["Taxa de Acertos"]).toBeCloseTo(0.6);
    await press(chemistryRecord, addButton.id);
    await press(chemistryRecord, addButton.id);
    const relationPatch = await built.app.inject({
      method: "PATCH",
      url: `/api/records/${wrongRecord}`,
      headers,
      payload: { properties: { "🗓️ QUESTÕES": [chemistryRecord] } },
    });
    expect(relationPatch.statusCode, relationPatch.body).toBe(200);
    erradasRows = await queryRecords(erradas.dataSourceId);
    expect(erradasRows.records[0]?.properties.Feitas).toEqual([2]);
    expect(erradasRows.records[0]?.properties["Taxa de Acertos"]).toBe(-1);

    // SIMULADOS with text scores parsed by formulas and a line chart view.
    const simulados = await createDatabase("SIMULADOS", [{ name: "Prova", type: "title" }]);
    const scoreProps: Record<string, { id: string }> = {};
    for (const label of ["Redação (0-1000)", "CH (0-1000)", "CN (0-1000)", "LC (0-1000)", "MT (0-1000)"]) {
      scoreProps[label] = (await addProperty(simulados.dataSourceId, label, "rich_text", {}))!;
    }
    await addProperty(simulados.dataSourceId, "Comentário", "rich_text", {});
    const totalFormula = (await addProperty(simulados.dataSourceId, "Nota Total (0-5000)", "formula", {
      expression:
        'toNumber(prop("LC (0-1000)")) + toNumber(prop("MT (0-1000)")) + toNumber(prop("CH (0-1000)")) + toNumber(prop("CN (0-1000)")) + toNumber(prop("Redação (0-1000)"))',
      display: "progress",
      maxValue: 5000,
      showValue: false,
      color: "green",
    }))!;
    await addProperty(simulados.dataSourceId, "% do Máx.", "formula", {
      expression:
        'if(empty(prop("Nota Total (0-5000)")), "0%", format(round(prop("Nota Total (0-5000)") / 5000 * 100, 1)) + "%")',
    });
    await addProperty(simulados.dataSourceId, "Barra de Status", "formula", {
      expression:
        'toNumber(prop("LC (0-1000)")) + toNumber(prop("MT (0-1000)")) + toNumber(prop("CH (0-1000)")) + toNumber(prop("CN (0-1000)")) + toNumber(prop("Redação (0-1000)"))',
      display: "progress",
      maxValue: 5000,
      showValue: false,
      color: "green",
    });
    expect(totalFormula.id).toBeTruthy();
    const enem2025 = await addRecord(simulados.dataSourceId, {
      Prova: "ENEM 2025",
      "Redação (0-1000)": "900",
      "CH (0-1000)": "600",
      "CN (0-1000)": "500",
      "LC (0-1000)": "400",
      "MT (0-1000)": "700",
    });
    await addRecord(simulados.dataSourceId, {
      Prova: "ENEM 2024",
      "Redação (0-1000)": "800",
      "CH (0-1000)": "500",
      "CN (0-1000)": "400",
      "LC (0-1000)": "300",
      "MT (0-1000)": "600",
    });
    const simRows = await queryRecords(simulados.dataSourceId);
    const sim2025 = simRows.records.find((row) => row.id === enem2025);
    expect(sim2025?.properties["Nota Total (0-5000)"]).toBe(3100);
    expect(sim2025?.properties["% do Máx."]).toBe("62%");
    expect(scoreProps["CH (0-1000)"].id).toBeTruthy();
    const chartView = await built.app.inject({
      method: "POST",
      url: `/api/databases/${simulados.databaseId}/views`,
      headers,
      payload: {
        name: "SIMULADO GRÁFICO",
        type: "chart",
        dataSourceId: simulados.dataSourceId,
        config: { chartType: "line", xAxis: "Prova", yAxis: "Nota Total (0-5000)" },
      },
    });
    expect(chartView.statusCode, chartView.body).toBe(201);
    const chartViewBody = chartView.json() as { view: { id: string; type: string; config: Record<string, unknown> } };
    expect(chartViewBody.view.type).toBe("chart");
    expect(chartViewBody.view.config).toMatchObject({
      chartType: "line",
      xAxis: "Prova",
      yAxis: "Nota Total (0-5000)",
    });
    const chartQuery = await built.app.inject({
      method: "GET",
      url: `/api/views/${chartViewBody.view.id}/query?limit=100`,
      headers: { cookie: session.cookie },
    });
    expect(chartQuery.statusCode, chartQuery.body).toBe(200);
    expect((chartQuery.json() as { records: unknown[] }).records).toHaveLength(2);

    // DESEMPENHO with rollups from SIMULADOS and an ifs chain selecting the score by Área.
    const desempenho = await createDatabase("DESEMPENHO", [{ name: "Área", type: "title" }]);
    await addProperty(desempenho.dataSourceId, "Prova", "relation", {
      dataSourceId: simulados.dataSourceId,
      type: "single_property",
    });
    await addProperty(desempenho.dataSourceId, "Máx", "number", {});
    for (const [rollupName, target] of [
      ["Nota Redação", "Redação (0-1000)"],
      ["Nota CH", "CH (0-1000)"],
      ["CN", "CN (0-1000)"],
      ["Linguagens", "LC (0-1000)"],
      ["Matemática", "MT (0-1000)"],
    ] as const) {
      await addProperty(desempenho.dataSourceId, rollupName, "rollup", {
        relationPropertyId: "Prova",
        targetPropertyId: target,
        function: "show_original",
      });
    }
    await addProperty(desempenho.dataSourceId, "Meu Desempenho", "formula", {
      expression:
        'ifs(prop("Área") == "Redação", toNumber(first(prop("Nota Redação"))), prop("Área") == "Ciências Humanas", toNumber(first(prop("Nota CH"))), prop("Área") == "Ciências da Natureza", toNumber(first(prop("CN"))), prop("Área") == "Linguagens", toNumber(first(prop("Linguagens"))), prop("Área") == "Matemática", toNumber(first(prop("Matemática"))), (toNumber(first(prop("Nota Redação"))) + toNumber(first(prop("Nota CH"))) + toNumber(first(prop("CN"))) + toNumber(first(prop("Linguagens"))) + toNumber(first(prop("Matemática")))) / 5)',
      display: "progress",
      precision: 0,
      maxValue: 1000,
      showValue: true,
      color: "green",
    });
    await addProperty(desempenho.dataSourceId, "Porcentagem", "formula", {
      expression: '(prop("Meu Desempenho") / prop("Máx")) * 100 + "%"',
    });
    await addRecord(desempenho.dataSourceId, {
      Área: "Ciências Humanas",
      Prova: [enem2025],
      Máx: 1000,
    });
    await addRecord(desempenho.dataSourceId, {
      Área: "Média",
      Prova: [enem2025],
      Máx: 1000,
    });
    const desempenhoRows = await queryRecords(desempenho.dataSourceId);
    expect(desempenhoRows.records.find((row) => row.properties.Área === "Ciências Humanas")?.properties).toMatchObject({
      "Meu Desempenho": 600,
      Porcentagem: "60%",
    });
    expect(desempenhoRows.records.find((row) => row.properties.Área === "Média")?.properties).toMatchObject({
      "Meu Desempenho": 620,
      Porcentagem: "62%",
    });

    // QUESTÕES FEITAS with aggregate progress formula and button block adding a dated log line.
    const feitas = await createDatabase("QUESTÕES FEITAS", [{ name: "ID", type: "title" }]);
    await addProperty(feitas.dataSourceId, "Data", "date", {});
    for (const subject of ["Matemática", "Química", "Física", "Português", "Biologia", "Geografia", "História"]) {
      await addProperty(feitas.dataSourceId, subject, "number", {});
    }
    await addProperty(feitas.dataSourceId, "Meta", "number", {});
    await addProperty(feitas.dataSourceId, "Atingido", "formula", {
      expression:
        'prop("Matemática") + prop("Química") + prop("Física") + prop("Português") + prop("Biologia") + prop("Geografia") + prop("História")',
    });
    await addProperty(feitas.dataSourceId, "Status", "formula", {
      expression: 'prop("Atingido") / prop("Meta")',
      display: "progress",
      numberFormat: "percent",
      precision: 0,
      maxValue: 1,
      showValue: true,
      color: "green",
    });
    await addRecord(feitas.dataSourceId, {
      ID: "1",
      Data: "2026-06-11",
      Matemática: 12,
      Química: 8,
      Física: 8,
      Português: 6,
      Biologia: 4,
      Geografia: 4,
      História: 4,
      Meta: 46,
    });
    const feitasRows = await queryRecords(feitas.dataSourceId);
    expect(feitasRows.records[0]?.properties.Atingido).toBe(46);
    expect(feitasRows.records[0]?.properties.Status).toBe(1);

    const page = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/pages`,
      headers,
      payload: { title: "DASHBOARD" },
    });
    expect(page.statusCode, page.body).toBe(201);
    const pageId = (page.json() as { page: { id: string } }).page.id;
    const block = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/blocks`,
      headers,
      payload: {
        type: "button",
        richText: [{ text: "Add line to LOG" }],
        content: {
          actions: [
            {
              type: "add_record",
              config: {
                databaseId: feitas.databaseId,
                title: "LOG {{today}}",
                propertyEdits: [
                  { property: "Data", value: "{{today}}" },
                  { property: "Meta", value: "46" },
                ],
              },
            },
          ],
        },
      },
    });
    expect(block.statusCode, block.body).toBe(201);
    const blockId = (block.json() as { block: { id: string } }).block.id;
    const executed = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/buttons/${blockId}/execute`,
      headers,
      payload: {},
    });
    expect(executed.statusCode, executed.body).toBe(200);
    const executedBody = executed.json() as { results: Array<{ type: string; result?: { recordId?: string } }> };
    expect(executedBody.results[0]?.type).toBe("add_record");
    const logRecordId = executedBody.results[0]?.result?.recordId;
    expect(logRecordId).toBeTruthy();
    const feitasAfterLog = await queryRecords(feitas.dataSourceId);
    const logRow = feitasAfterLog.records.find((row) => row.id === logRecordId);
    expect(String(logRow?.properties.ID)).toContain("LOG ");
    expect(logRow?.properties.Meta).toBe(46);
    expect(String(logRow?.properties.Data)).toMatch(/^\d{4}-\d{2}-\d{2}/);

    // Formula patch validates display configuration and updates computed values.
    const patchInvalid = await built.app.inject({
      method: "PATCH",
      url: `/api/database-properties/${barraQuestoes.id}`,
      headers,
      payload: { config: { maxValue: 0 } },
    });
    expect(patchInvalid.statusCode).toBe(400);
    const patchValid = await built.app.inject({
      method: "PATCH",
      url: `/api/database-properties/${barraQuestoes.id}`,
      headers,
      payload: { config: { maxValue: 1, showValue: false, color: "blue" } },
    });
    expect(patchValid.statusCode, patchValid.body).toBe(200);
  });
});
