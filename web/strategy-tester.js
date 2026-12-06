(() => {
  const {el, select, paramFields, catalog, request} = window.MarketStudies;
  const INDICES = [["NIFTY", "Nifty 50"], ["NIFTY500", "Nifty 500"],
    ["SENSEX", "Sensex"], ["BANKNIFTY", "Bank Nifty"]];
  const FRAMES = [["daily", "Daily"], ["weekly", "Weekly"], ["monthly", "Monthly"]];
  const COMPARISONS = ["crosses above", "crosses below", "above", "below", "at least", "at most"];
  const format = (value, unit = "") => value == null ? "—" : Number(value).toLocaleString("en-IN", {maximumFractionDigits: 2}) + unit;
  const dateFormat = new Intl.DateTimeFormat("en-CA", {timeZone: "Asia/Kolkata",
    year: "numeric", month: "2-digit", day: "2-digit"});

  function label(text, input) {
    const node = el("label", text);
    node.append(input);
    return node;
  }
  function button(text, handler) {
    const node = el("button", text, {type: "button"});
    node.onclick = handler;
    return node;
  }
  function storageRead() {
    try { return new Map(JSON.parse(localStorage.getItem("market-lab-stock-lists") || "[]")); }
    catch (_) { return new Map(); }
  }
  function table(headers) {
    const table = el("table");
    const row = el("tr");
    headers.forEach(value => row.append(el("th", value, {scope: "col"})));
    const head = el("thead"), body = el("tbody");
    head.append(row);
    table.append(head, body);
    const scroll = el("div", null, {class: "tester-scroll"});
    scroll.append(table);
    return {scroll, body, row(values) {
      const tr = el("tr");
      values.forEach(value => {
        const cell = el("td");
        if (value instanceof Node) cell.append(value);
        else cell.textContent = value;
        tr.append(cell);
      });
      body.append(tr);
    }};
  }

  function stockSearch(addStock, removeLastStock) {
    const node = el("div", null, {class: "tester-stock-search"});
    const input = el("input", null, {type: "search", placeholder: "e.g. Kotak Mahindra Bank", maxlength: 80, autocomplete: "off",
      role: "combobox", "aria-autocomplete": "list", "aria-expanded": "false", "aria-controls": "tester-stock-results"});
    const results = el("div", null, {id: "tester-stock-results", role: "listbox", "aria-label": "Stock suggestions", hidden: ""});
    const status = el("small", "", {role: "status", class: "muted"});
    node.append(label("Find NSE stock by name or symbol", input), results, status);
    let matches = [], selected = -1, timer, requestId = 0;
    function close() {
      requestId++;
      clearTimeout(timer);
      results.hidden = true;
      input.setAttribute("aria-expanded", "false");
      input.removeAttribute("aria-activedescendant");
      status.textContent = "";
      status.classList.remove("stock-added");
      matches = [];
      selected = -1;
    }
    function choose(index) {
      if (!matches[index]) return;
      const {message, added} = addStock(matches[index]);
      input.value = "";
      close();
      input.focus();
      status.textContent = message;
      status.classList.toggle("stock-added", added);
    }
    function activate(index) {
      selected = index;
      [...results.children].forEach((row, i) => row.setAttribute("aria-selected", String(i === index)));
      const row = results.children[index];
      input.setAttribute("aria-activedescendant", row.id);
      row.scrollIntoView({block: "nearest"});
    }
    input.oninput = () => {
      close();
      const query = input.value.trim(), id = requestId;
      if (!query) return;
      status.textContent = "Searching…";
      timer = setTimeout(async () => {
        try {
          const records = await request("/api/search?type=stock&q=" + encodeURIComponent(query));
          if (requestId !== id) return;
          matches = records;
          results.replaceChildren();
          records.forEach((stock, index) => {
            const option = el("div", null, {id: "tester-stock-option-" + index, role: "option", "aria-selected": "false"});
            option.append(el("strong", stock.sym), el("span", stock.name));
            option.onpointerdown = event => event.preventDefault();
            option.onclick = () => choose(index);
            results.append(option);
          });
          results.hidden = !records.length;
          input.setAttribute("aria-expanded", String(records.length > 0));
          status.textContent = records.length ? "" : "No matching NSE stocks.";
        } catch (error) {
          if (requestId === id) status.textContent = "Stock search is unavailable. Try again.";
        }
      }, 180);
    };
    input.onkeydown = event => {
      if (event.isComposing) return;
      if (event.key === "Backspace" && !input.value) {
        if (!event.repeat && removeLastStock()) event.preventDefault();
        return;
      }
      if (event.key === "Escape") { close(); return; }
      if (event.key === "Enter") {
        event.preventDefault();
        if (matches.length) choose(Math.max(0, selected));
      }
      if (matches.length && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
        event.preventDefault();
        const next = selected === -1 ? (event.key === "ArrowDown" ? 0 : matches.length - 1)
          : (selected + (event.key === "ArrowDown" ? 1 : -1) + matches.length) % matches.length;
        activate(next);
      }
    };
    input.onblur = close;
    input.onfocus = () => { if (input.value.trim()) input.oninput(); };
    return {node, input};
  }

  function makeOperand(registry, side, initial) {
    const markets = [["open", "Open"], ["high", "High"], ["low", "Low"], ["close", "Close"], ["volume", "Volume"]];
    const indicators = Object.entries(registry).filter(([key]) => key !== "vwap")
      .map(([key, value]) => [key, value.label]);
    const name = select([["number", "Number"], ...markets, ...indicators], side + " value");
    const frame = select(FRAMES, side + " timeframe");
    const value = el("input", null, {type: "number", step: "any", value: initial.value ?? 0, required: ""});
    name.value = initial.name;
    frame.value = initial.timeframe || "daily";
    const node = el("div", null, {class: "tester-operand"});
    let params, output;
    const render = () => {
      params = output = null;
      node.replaceChildren(label(side, name));
      if (name.value === "number") {
        node.append(label("Threshold", value));
        return;
      }
      node.append(label("Timeframe", frame));
      const spec = registry[name.value];
      if (!spec) return;
      params = paramFields(spec);
      if (spec.outputs.length > 1) {
        output = select(spec.outputs.map(key => [key, key]), side + " indicator output");
        node.append(label("Line", output));
      }
      node.append(params.node);
    };
    name.onchange = render;
    render();
    return {node, read() {
      if (name.value === "number") return {name: name.value, value: value.valueAsNumber};
      return {name: name.value, timeframe: frame.value, params: params?.read(), output: output?.value};
    }};
  }

  function makeGroup(registry, action, initialOp, threshold) {
    const group = el("fieldset", null, {class: "tester-group"});
    const join = select([["all", "All conditions (AND)"], ["any", "Any condition (OR)"]], action + " match");
    const list = el("div", null, {class: "tester-rules"});
    const rules = [];
    const add = button("Add condition", () => addRule("above", 0, "close"));
    function updateButtons() {
      rules.forEach(rule => rule.remove.disabled = rules.length === 1);
      add.disabled = rules.length >= 12;
    }
    function addRule(op, value, name) {
      const left = makeOperand(registry, "Left", {name, timeframe: name === "rsi" ? "monthly" : "daily"});
      const right = makeOperand(registry, "Right", {name: "number", value});
      const comparison = select(COMPARISONS.map(v => [v, v]), action + " comparison");
      comparison.value = op;
      const row = el("div", null, {class: "tester-rule"});
      const rule = {read: () => ({left: left.read(), op: comparison.value, right: right.read()})};
      rule.remove = button("Remove", () => {
        rules.splice(rules.indexOf(rule), 1);
        row.remove();
        updateButtons();
      });
      row.append(left.node, label("Comparison", comparison), right.node, rule.remove);
      list.append(row);
      rules.push(rule);
      updateButtons();
    }
    group.append(el("legend", action), label("Match", join), list, add);
    addRule(initialOp, threshold, "rsi");
    return {node: group, read: () => ({join: join.value, rules: rules.map(rule => rule.read())})};
  }

  function mount(root) {
    const heading = el("h2", "Strategy Tester");
    const intro = el("p", "Build entry and exit rules, then test an index or compare individual stocks.");
    const loadStatus = el("p", "Loading the rule builder…", {role: "status"});
    root.append(heading, intro, loadStatus);
    function start() {
      catalog().then(registry => {
        loadStatus.remove();
        build(root, registry);
      }).catch(error => {
        loadStatus.replaceChildren(document.createTextNode(error.message + " "), button("Retry", start));
      });
    }
    start();
  }

  function build(root, registry) {
    const form = el("form");
    const inputs = el("div", null, {class: "tester-inputs"});
    const mode = select([["index", "Index itself"], ["members", "Index constituents"], ["custom", "Custom stocks"]], "Test target");
    const index = select(INDICES, "Index");
    const range = select([["5", "Last 5 years"], ["6", "Last 6 years"], ["10", "Last 10 years"], ["custom", "Custom dates"]], "Date preset");
    const start = el("input", null, {type: "date", required: ""});
    const end = el("input", null, {type: "date", required: "", max: dateFormat.format(new Date())});
    const cost = el("input", null, {type: "number", value: 0.1, step: "any", min: 0, max: 10, required: ""});
    const download = el("input", null, {type: "checkbox"});
    const saved = select([], "Saved stock lists");
    const listName = el("input", null, {type: "text", maxlength: 45, placeholder: "e.g. My watchlist"});
    const lists = storageRead();
    const listStatus = el("span", "", {role: "status"});
    const indexLabel = label("Index", index);
    const downloadLabel = label("Download extra history (index or up to 30 stocks)", download);
    downloadLabel.className = "tester-checkbox";
    const custom = el("div", null, {class: "tester-custom"});
    const listControls = el("div", null, {class: "tester-inputs"});
    const stockList = el("ul", null, {class: "tester-stock-list", role: "list", "aria-label": "Selected stocks"});
    const stocks = new Map();
    let pendingList;
    function showStocks() {
      stockList.replaceChildren();
      for (const [sym, name] of stocks) {
        const chip = el("li");
        const remove = button("×", () => {
          removeStock(sym);
          finder.input.focus();
        });
        remove.setAttribute("aria-label", "Remove " + name + " (" + sym + ")");
        chip.append(el("span", name), remove);
        stockList.append(chip);
      }
    }
    function removeStock(sym) {
      pendingList?.abort();
      if (!stocks.delete(sym)) return false;
      showStocks();
      listStatus.textContent = sym + " removed.";
      return true;
    }
    const saveLists = () => {
      try { localStorage.setItem("market-lab-stock-lists", JSON.stringify([...lists])); }
      catch (_) { listStatus.textContent = "Saved for this page only. Browser storage is unavailable."; }
    };
    function listOptions(selected = "") {
      saved.replaceChildren(el("option", "Select a list", {value: ""}));
      for (const key of lists.keys()) saved.append(el("option", key, {value: key}));
      saved.value = selected;
    }
    listControls.append(label("Saved lists", saved), label("List name", listName),
      button("Save list", () => {
        if (pendingList) return;
        const name = listName.value.trim();
        if (!name || !stocks.size) {
          listStatus.textContent = "Enter a list name and select at least one stock.";
          return;
        }
        if (lists.size >= 50 && !lists.has(name)) {
          listStatus.textContent = "Delete a saved list before creating another.";
          return;
        }
        lists.set(name, [...stocks.keys()]);
        listOptions(name);
        listStatus.textContent = "List saved.";
        saveLists();
      }), button("Delete list", () => {
        if (!saved.value) return;
        pendingList?.abort();
        lists.delete(saved.value);
        listOptions();
        listName.value = "";
        listStatus.textContent = "List deleted.";
        saveLists();
      }), listStatus);
    const finder = stockSearch(({sym, name}) => {
      if (stocks.has(sym)) return {message: sym + " is already on the list.", added: false};
      if (stocks.size >= 600) return {message: "The list can hold up to 600 stocks.", added: false};
      stocks.set(sym, name);
      showStocks();
      listStatus.textContent = "";
      return {message: sym + " added.", added: true};
    }, () => removeStock([...stocks.keys()].at(-1)));
    custom.append(finder.node, stockList, listControls);
    saved.onchange = async () => {
      pendingList?.abort();
      const name = saved.value;
      if (!name) {
        listStatus.textContent = "";
        return;
      }
      const controller = new AbortController();
      pendingList = controller;
      finder.input.disabled = true;
      listStatus.textContent = "Loading saved stocks…";
      try {
        const symbols = lists.get(name);
        const records = await request("/api/lab/stock-lookup", {symbols}, controller.signal);
        if (controller.signal.aborted) return;
        stocks.clear();
        records.forEach(({sym, name}) => stocks.set(sym, name));
        showStocks();
        listName.value = name;
        listStatus.textContent = records.length < symbols.length
          ? "Some saved symbols could not be found in the stock directory." : "";
      } catch (error) {
        if (!controller.signal.aborted) listStatus.textContent = "Could not load saved stocks. Try again.";
      } finally {
        if (pendingList === controller) {
          pendingList = undefined;
          finder.input.disabled = false;
        }
      }
    };
    listOptions();
    function updateMode() {
      custom.hidden = mode.value !== "custom";
      indexLabel.hidden = mode.value === "custom";
      downloadLabel.hidden = mode.value === "members";
      if (mode.value === "members") download.checked = false;
    }
    mode.onchange = updateMode;
    updateMode();
    function setDates() {
      if (range.value === "custom") return;
      end.value = dateFormat.format(new Date());
      const [year, month, day] = end.value.split("-").map(Number);
      const earlierYear = year - Number(range.value);
      const lastDay = new Date(Date.UTC(earlierYear, month, 0)).getUTCDate();
      start.value = new Date(Date.UTC(earlierYear, month - 1, Math.min(day, lastDay))).toISOString().slice(0, 10);
    }
    range.onchange = setDates;
    start.onchange = end.onchange = () => { range.value = "custom"; };
    setDates();
    inputs.append(label("Test target", mode), indexLabel, label("Date range", range), label("Start", start),
      label("End", end), label("Cost per side (%)", cost), downloadLabel);

    const entry = makeGroup(registry, "Entry", "crosses above", 50);
    const exit = makeGroup(registry, "Exit", "crosses below", 40);
    const note = el("p", "Long only. Signals use completed candles. Orders fill at the next available session’s open. Each symbol starts with its own balance.", {class: "muted"});
    const run = el("button", "Run backtest", {type: "submit", class: "tester-run"});
    const state = el("p", "", {role: "status"});
    const report = el("div", null, {class: "tester-report"});
    form.append(inputs, custom, entry.node, exit.node, note, run, state);
    root.append(form, report);

    let chart;
    window.addEventListener("themechange", () => chart?.applyOptions(window.MarketTheme.chartOptions()));
    function clearChart() {
      chart?.remove();
      chart = null;
    }
    function showDetail(container, item) {
      clearChart();
      container.replaceChildren();
      const summary = el("p", [
        "Return " + format(item.return, "%"), "Buy and hold " + format(item.buyHold, "%"),
        "Max drawdown " + format(item.drawdown, "%"), "Win rate " + format(item.winRate, "%"),
        item.trades + " closed trades",
      ].join(" · "));
      container.append(el("h3", item.symbol), summary,
        el("p", "Evaluated " + item.from + " to " + item.to + " · Available candles from " + item.historyFrom, {class: "muted"}));
      if (item.downloadIssue) container.append(el("p", "Used available cached data. " + item.downloadIssue, {class: "muted"}));
      if (window.LightweightCharts && item.equity.length > 1) {
        const plot = el("div", null, {class: "tester-equity", "aria-label": "Strategy and buy-and-hold equity curve"});
        container.append(el("div", "Equity from 100 · Blue: strategy · Grey: buy and hold", {class: "muted"}), plot);
        chart = LightweightCharts.createChart(plot, {...window.MarketTheme.chartOptions(), autoSize: true});
        const series = [[chart.addLineSeries({color: "#4f87ee", priceLineVisible: false}), "strategy"],
          [chart.addLineSeries({color: "#8b95a6", priceLineVisible: false}), "buyHold"]];
        for (const [line, key] of series) line.setData(item.equity.map(point => ({time: point.date, value: point[key]})));
        chart.timeScale().fitContent();
      }
      const trades = table(["Entry signal", "Entry", "Entry price", "Exit signal", "Exit", "Exit price", "Return"]);
      const log = [...item.tradeLog];
      if (item.openTrade) log.push(item.openTrade);
      for (const trade of log) trades.row([trade.entrySignal, trade.entry, format(trade.entryPrice), trade.exitSignal || "—",
        trade.exit || "Open", format(trade.exitPrice), format(trade.return, "%")]);
      container.append(el("h4", "Trade log"), log.length ? trades.scroll : el("p", "No orders filled in this date range."));
    }

    form.onsubmit = async event => {
      event.preventDefault();
      if (mode.value === "custom" && (pendingList || !stocks.size)) {
        state.textContent = pendingList ? "Loading saved stocks…" : "Select at least one stock to run a backtest.";
        return;
      }
      const body = {mode: mode.value, universe: index.value, symbols: [...stocks.keys()], start: start.value,
        end: end.value, cost: cost.valueAsNumber, download: download.checked, entry: entry.read(), exit: exit.read()};
      run.disabled = true;
      clearChart();
      report.replaceChildren();
      state.textContent = "Running backtest…";
      try {
        const data = await request("/api/lab/custom-backtest", body);
        state.textContent = data.results.length + " of " + data.requested + " symbols evaluated.";
        report.append(el("p", data.source, {class: "muted"}));
        if (data.skipped.length) {
          const missing = el("details");
          missing.append(el("summary", data.skipped.length + " symbols skipped"));
          const list = el("ul");
          data.skipped.forEach(item => list.append(el("li", item.symbol + " · " + item.reason)));
          missing.append(list);
          report.append(missing);
        }
        if (!data.results.length) return;
        const detail = el("div", null, {class: "tester-detail", "aria-live": "polite"});
        if (data.results.length === 1 && data.results[0].equity) {
          report.append(detail);
          showDetail(detail, data.results[0]);
          return;
        }
        const results = table(["Symbol", "Return", "Buy & hold", "Max drawdown", "Trade count", "Evaluated from", "Through"]);
        let selected = 0;
        for (const item of data.results) {
          const open = button(item.symbol, async () => {
            const sequence = ++selected;
            clearChart();
            detail.textContent = "Loading " + item.symbol + "…";
            try {
              const result = await request("/api/lab/custom-backtest", {...body, detail: item.symbol, download: false});
              if (sequence !== selected || !detail.isConnected) return;
              if (!result.results.length) throw new Error(result.skipped[0]?.reason || "No detail is available.");
              showDetail(detail, result.results[0]);
            } catch (error) {
              if (sequence === selected && detail.isConnected) detail.textContent = error.message;
            }
          });
          results.row([open, format(item.return, "%"), format(item.buyHold, "%"), format(item.drawdown, "%"),
            item.trades, item.from, item.to]);
        }
        report.append(el("h3", "Results by symbol"), results.scroll, detail);
      } catch (error) {
        state.textContent = error.message;
      } finally {
        run.disabled = false;
      }
    };
  }
  window.MarketTester = {mount};
})();
