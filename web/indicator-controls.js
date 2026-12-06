(() => {
  const colors = ["#4f87ee", "#dc6e9e", "#b48aec", "#d99630", "#369f86", "#5b9fec"];
  let catalogRequest;
  async function request(url, body, signal) {
    const options = body === undefined ? {} : {
      method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(body), signal,
    };
    const response = await fetch(url, options);
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Request failed.");
    return result;
  }
  function catalog() {
    if (!catalogRequest) catalogRequest = request("/api/indicators").catch(error => {
      catalogRequest = null;
      throw error;
    });
    return catalogRequest;
  }
  function el(tag, text, attrs = {}) {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    return node;
  }
  function select(options, label) {
    const node = el("select", null, {"aria-label": label});
    for (const [value, title] of options) node.append(el("option", title, {value}));
    return node;
  }
  function paramFields(study, includeWidths = false, values = {}) {
    const wrapper = el("div", null, {class: "study-fields"});
    const inputs = study.params.map(param => {
      if (includeWidths && study.widths && param.key === "width") {
        return [el("input", null, {type: "text", value: (values.widths || [1, 2]).join(", "), required: ""}), "widths", "Band widths"];
      }
      const width = param.key === "width";
      const input = el("input", null, {type: "number", value: values[param.key] ?? param.default, required: "",
        min: width ? 0.1 : 1, max: width ? 10 : 500, step: width ? "any" : 1});
      return [input, param.key, param.label];
    });
    for (const [input, , label] of inputs) {
      const item = el("label", label);
      item.append(input);
      wrapper.append(item);
    }
    return {node: wrapper, read: () => Object.fromEntries(inputs.map(([input, key]) => [
      key, key === "widths" ? input.value.split(",").map(value => Number(value.trim())) : input.valueAsNumber,
    ]))};
  }

  function attach({controls, panes}) {
    const menu = el("details", null, {class: "study-menu"});
    menu.append(el("summary", "Indicators"));
    controls.append(menu);
    const form = el("form");
    const status = el("div", "", {role: "status", class: "study-status"});
    const active = el("div", null, {class: "study-active"});
    menu.append(form, active, status);
    const studies = [];
    let registry, chart, candles, timeframe, fetchController, timer, generation = 0;
    const theme = () => window.MarketTheme.chartOptions();
    const sync = range => {
      if (range) studies.forEach(study => study.pane?.timeScale().setVisibleLogicalRange(range));
    };
    const applyTheme = () => studies.forEach(study => study.pane?.applyOptions(theme()));
    window.addEventListener("themechange", applyTheme);

    function clear(study) {
      if (study.pane) study.pane.remove();
      else if (chart) for (const series of study.lines.values()) chart.removeSeries(series);
      study.holder?.remove();
      study.pane = study.holder = null;
      study.lines.clear();
    }
    function paint(study, result) {
      study.note.textContent = result.note;
      if (result.note) {
        clear(study);
        return;
      }
      const spec = registry[study.name];
      if (spec.pane === "separate" && !study.pane) {
        const holder = el("div", null, {class: "indicator-pane"});
        const plot = el("div", null, {class: "indicator-plot"});
        holder.append(el("div", study.label, {class: "indicator-title"}), plot);
        panes.append(holder);
        study.holder = holder;
        study.pane = LightweightCharts.createChart(plot, {
          ...theme(), autoSize: true, handleScroll: false, handleScale: false,
          timeScale: {...theme().timeScale, visible: false}, rightPriceScale: {
            ...theme().rightPriceScale, minimumWidth: 78,
          },
        });
      }
      const destination = study.pane || chart;
      Object.entries(result.series).forEach(([output, values], index) => {
        if (!study.lines.has(output)) {
          const color = colors[(study.color + Math.floor((index + 1) / 2)) % colors.length];
          const options = {color, title: output === "value" ? study.label : output,
            priceLineVisible: false, lastValueVisible: true, lineWidth: index ? 1 : 2};
          if (["obv", "atr", "macd"].includes(study.name)) options.priceFormat = {type: study.name === "obv" ? "volume" : "price"};
          study.lines.set(output, output === "histogram" ? destination.addHistogramSeries(options) : destination.addLineSeries(options));
        }
        study.lines.get(output).setData(values.map((value, i) => value === null
          ? {time: candles[i].time} : {time: candles[i].time, value}));
      });
      sync(chart.timeScale().getVisibleLogicalRange());
    }
    async function calculate() {
      clearTimeout(timer);
      timer = null;
      if (!candles?.length || !studies.length || !registry) return;
      fetchController?.abort();
      fetchController = new AbortController();
      const requestId = ++generation;
      const selected = [...studies];
      try {
        const result = await request("/api/indicators", {candles, timeframe, studies: selected.map(({name, params}) => ({name, params}))}, fetchController.signal);
        if (generation !== requestId) return;
        selected.forEach((study, index) => paint(study, result[index]));
        status.textContent = "";
      } catch (error) {
        if (generation === requestId && error.name !== "AbortError") status.textContent = error.message;
      }
    }
    function drawForm() {
      const options = Object.entries(registry).map(([key, study]) => [key, study.label]);
      const list = el("div", null, {class: "study-drafts"});
      const another = el("button", "Add another row", {type: "button"});
      const add = el("button", "Add indicators", {type: "submit"});
      const editor = el("form", null, {hidden: ""});
      const drafts = [];
      form.replaceChildren(list, another, add);
      form.after(editor);
      let editing;

      function spec(name, params) {
        if (params.widths && (params.widths.length > 4 || params.widths.some(width => !Number.isFinite(width) || width < .1 || width > 10))) {
          throw new Error("Enter one to four widths between 0.1 and 10, separated by commas.");
        }
        if (name === "macd" && params.fast >= params.slow) {
          throw new Error("MACD fast period must be shorter than its slow period.");
        }
        const width = params.widths?.join(", ");
        const label = registry[name].label + (params.period ? " (" + params.period + ")" : "") + (width ? " · " + width + "σ" : "");
        return {name, params, label};
      }
      function updateDraftButtons() {
        another.disabled = drafts.length + studies.length >= 20;
        drafts.forEach(row => { row.remove.disabled = drafts.length === 1; });
      }
      function appendDraft(name) {
        const row = el("div", null, {class: "study-draft"});
        const chooser = select(options, "Indicator");
        chooser.value = name;
        const remove = el("button", "Remove row", {type: "button"});
        let fields;
        function renderFields() {
          fields = paramFields(registry[chooser.value], true);
          row.replaceChildren(chooser, fields.node, remove);
        }
        const draft = {read: () => spec(chooser.value, fields.read()), remove};
        chooser.onchange = renderFields;
        remove.onclick = () => {
          drafts.splice(drafts.indexOf(draft), 1);
          row.remove();
          updateDraftButtons();
        };
        drafts.push(draft);
        list.append(row);
        renderFields();
        updateDraftButtons();
        return chooser;
      }
      function stopEditing() {
        editing = null;
        editor.hidden = true;
        editor.replaceChildren();
        form.hidden = false;
        status.textContent = "";
      }
      function updateLabel(study) {
        study.title.textContent = study.label;
        study.remove.setAttribute("aria-label", "Remove " + study.label);
        study.edit.setAttribute("aria-label", "Edit " + study.label);
      }
      function startEditing(study) {
        editing = study;
        form.hidden = true;
        editor.hidden = false;
        const fields = paramFields(registry[study.name], true, study.params);
        const cancel = el("button", "Cancel edit", {type: "button"});
        cancel.onclick = () => { stopEditing(); study.edit.focus(); };
        editor.replaceChildren(el("span", "Edit " + study.label), fields.node, el("button", "Apply", {type: "submit"}), cancel);
        editor.onsubmit = event => {
          event.preventDefault();
          try {
            const next = spec(study.name, fields.read());
            clear(study);
            Object.assign(study, next);
            updateLabel(study);
            stopEditing();
            study.edit.focus();
            calculate();
          } catch (error) {
            status.textContent = error.message;
          }
        };
        (fields.node.querySelector("input") || cancel).focus();
      }
      function addStudy(next) {
        const badge = el("div", null, {class: "study-chip"});
        const note = el("small", "", {role: "status"});
        const title = el("span");
        const remove = el("button", "×", {type: "button"});
        const edit = el("button", "Edit", {type: "button"});
        const study = {...next, note, title, remove, edit, lines: new Map(), color: studies.length};
        updateLabel(study);
        edit.onclick = () => startEditing(study);
        remove.onclick = () => {
          generation++;
          fetchController?.abort();
          studies.splice(studies.indexOf(study), 1);
          clear(study);
          if (editing === study) stopEditing();
          badge.remove();
          status.textContent = "";
          updateDraftButtons();
          calculate();
        };
        badge.append(title, note, edit, remove);
        active.append(badge);
        studies.push(study);
      }
      another.onclick = () => appendDraft("sma").focus();
      form.onsubmit = event => {
        event.preventDefault();
        if (studies.length + drafts.length > 20) {
          status.textContent = "Choose up to 20 active indicators.";
          return;
        }
        try {
          const batch = drafts.map(row => row.read());
          batch.forEach(addStudy);
          drafts.length = 0;
          list.replaceChildren();
          appendDraft(batch[0].name);
          status.textContent = "";
          calculate();
        } catch (error) {
          status.textContent = error.message;
        }
      };
      appendDraft("rsi");
    }
    menu.addEventListener("toggle", async () => {
      if (menu.open && !registry) {
        try {
          status.textContent = "Loading indicators…";
          registry = await catalog();
          drawForm();
          status.textContent = "";
        } catch (error) {
          status.textContent = error.message;
        }
      }
    });
    return {
      reset() {
        generation++;
        fetchController?.abort();
        clearTimeout(timer);
        timer = null;
        candles = null;
        studies.forEach(clear);
      },
      set(priceChart, data, tf) {
        if (chart !== priceChart) {
          chart = priceChart;
          chart.priceScale("right").applyOptions({minimumWidth: 78});
          chart.timeScale().subscribeVisibleLogicalRangeChange(sync);
        }
        candles = data;
        timeframe = tf;
        calculate();
      },
      live() {
        if (studies.length && !timer) timer = setTimeout(calculate, 4000);
      },
    };
  }
  window.MarketStudies = {attach, catalog, request, el, select, paramFields};
})();
