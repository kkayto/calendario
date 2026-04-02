const GLPI_URL = "http://10.68.102.187/glpi/apirest.php";
const USER_TOKEN = "fDuVPehSLPsokPBy6F3AEovv9aARfhTTvBxUVpwS";
const APP_TOKEN = "R8BqBpfzfnz434ei9TELlEu0LeQgBNe3wZXxWK0Q";
const MANUAL_URL = "http://siurbintranet/static/Manual_Reserva.pdf";

const ITEM_CONFIG = {
  21: { nome: "5o andar", filtro: "andar-5", classe: "evento-andar-5" },
  30: { nome: "1o andar", filtro: "andar-1", classe: "evento-andar-1" },
  20: { nome: "4o andar", filtro: "andar-4", classe: "evento-andar-4" },
  29: { nome: "2o andar", filtro: "andar-2", classe: "evento-andar-2" },
  8: { nome: "Auditorio", filtro: "auditorio", classe: "evento-auditorio" }
};

const state = {
  calendar: null,
  eventos: [],
  filtroAtivo: "todos",
  nomesItens: new Map(),
  calendarLoaded: false,
  calendarLoading: false,
  lastFocusedElement: null
};

function getElement(id) {
  return document.getElementById(id);
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function formatarDataHora(value) {
  if (!value) {
    return "";
  }

  return new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "short",
    timeStyle: "short"
  }).format(new Date(value));
}

function atualizarStatus(tipo, mensagem) {
  const indicator = getElement("statusIndicator");
  if (!indicator) {
    return;
  }

  const icons = {
    loading: "fas fa-circle-notch fa-spin",
    success: "fas fa-check-circle",
    error: "fas fa-exclamation-triangle"
  };

  indicator.className = `status-indicator status-${tipo}`;
  indicator.innerHTML = `<i class="${icons[tipo] || "fas fa-info-circle"}"></i>${escapeHtml(mensagem)}`;
}

function popupCalendarioAberto() {
  return getElement("calendarPopup")?.classList.contains("is-open");
}

function abrirManual() {
  window.open(MANUAL_URL, "_blank", "noopener,noreferrer");
}

function obterHeaders(sessionToken) {
  const headers = {
    "App-Token": APP_TOKEN
  };

  if (sessionToken) {
    headers["Session-Token"] = sessionToken;
  } else {
    headers.Authorization = `user_token ${USER_TOKEN}`;
  }

  return headers;
}

async function iniciarSessao() {
  const response = await fetch(`${GLPI_URL}/initSession?get_full_session=true`, {
    method: "GET",
    headers: obterHeaders()
  });

  if (!response.ok) {
    throw new Error(`Erro ao iniciar sessao: ${response.status} ${response.statusText}`);
  }

  const data = await response.json();
  if (!data.session_token) {
    throw new Error("A API nao retornou session_token.");
  }

  return data.session_token;
}

function reservaCancelada(reserva) {
  const texto = `${reserva.statusText || ""} ${reserva.comment || ""}`.toUpperCase();
  return texto.includes("CANCELADA");
}

async function buscarTodasAsReservas(sessionToken) {
  const reservas = [];
  let start = 0;
  const pageSize = 50;
  let total = Number.POSITIVE_INFINITY;

  while (start < total) {
    const url = new URL(`${GLPI_URL}/Reservation`);
    url.searchParams.set("range", `${start}-${start + pageSize - 1}`);
    url.searchParams.set("order", "ASC");

    const response = await fetch(url, {
      headers: obterHeaders(sessionToken)
    });

    if (!response.ok) {
      throw new Error(`Erro ao buscar reservas: ${response.status} ${response.statusText}`);
    }

    const contentRange = response.headers.get("Content-Range");
    if (contentRange && contentRange.includes("/")) {
      total = Number.parseInt(contentRange.split("/")[1], 10);
    }

    const page = await response.json();
    if (!Array.isArray(page) || page.length === 0) {
      break;
    }

    reservas.push(...page);
    start += page.length;
  }

  return reservas
    .filter((reserva) => !reservaCancelada(reserva))
    .filter((reserva, index, lista) => index === lista.findIndex((item) => item.id === reserva.id));
}

function obterConfigItem(itemId) {
  return ITEM_CONFIG[itemId] || { nome: `Item ${itemId}`, filtro: "todos", classe: "" };
}

async function buscarNomeItem(itemId, sessionToken) {
  if (state.nomesItens.has(itemId)) {
    return state.nomesItens.get(itemId);
  }

  const config = obterConfigItem(itemId);
  if (ITEM_CONFIG[itemId]) {
    state.nomesItens.set(itemId, config.nome);
    return config.nome;
  }

  try {
    const response = await fetch(`${GLPI_URL}/ReservationItem/${itemId}`, {
      headers: obterHeaders(sessionToken)
    });

    if (!response.ok) {
      state.nomesItens.set(itemId, config.nome);
      return config.nome;
    }

    const data = await response.json();
    const nome = data?.name || config.nome;
    state.nomesItens.set(itemId, nome);
    return nome;
  } catch (error) {
    console.error(`Erro ao buscar item ${itemId}:`, error);
    state.nomesItens.set(itemId, config.nome);
    return config.nome;
  }
}

async function transformarReservaEmEvento(reserva, sessionToken) {
  const itemId = Number(reserva.reservationitems_id);
  const config = obterConfigItem(itemId);
  const nomeItem = obterConfigItem(itemId).nome;
  const comentario = (reserva.comment || "").trim();
  const titulo = comentario ? `${nomeItem} - ${comentario}` : nomeItem;

  return {
    title: titulo,
    start: reserva.begin,
    end: reserva.end,
    classNames: config.classe ? [config.classe] : [],
    extendedProps: {
      id: reserva.id,
      comment: comentario,
      item: nomeItem,
      itemId,
      filtro: config.filtro
    }
  };
}

function sincronizarLegenda() {
  document.querySelectorAll(".legend-item").forEach((item) => {
    const ativo = item.dataset.filter === state.filtroAtivo;
    item.classList.toggle("active", ativo);
    item.setAttribute("aria-pressed", ativo ? "true" : "false");

    const color = item.querySelector(".legend-color");
    if (color) {
      color.classList.toggle("active", ativo);
    }
  });
}

function aplicarFiltro() {
  if (!state.calendar) {
    return;
  }

  const eventosFiltrados = state.filtroAtivo === "todos"
    ? state.eventos
    : state.eventos.filter((evento) => evento.extendedProps.filtro === state.filtroAtivo);

  state.calendar.removeAllEvents();
  state.calendar.addEventSource(eventosFiltrados);
  atualizarStatus("success", `${eventosFiltrados.length} reserva(s) exibida(s)`);
}

function setFilter(filter) {
  state.filtroAtivo = filter;
  sincronizarLegenda();
  aplicarFiltro();
}

function toggleFilter(filter) {
  setFilter(filter);
}

function preencherModal(evento) {
  const modalBody = getElement("modalBody");
  if (!modalBody) {
    return;
  }

  const props = evento.extendedProps;
  const inicio = formatarDataHora(evento.start);
  const fim = evento.end ? formatarDataHora(evento.end) : "";

  modalBody.innerHTML = `
    <div class="modal-info">
      <strong><i class="fas fa-map-marker-alt"></i> Local:</strong>
      ${escapeHtml(props.item)}
    </div>
    <div class="modal-info">
      <strong><i class="fas fa-calendar-day"></i> Periodo:</strong><br>
      <strong>Inicio:</strong> ${escapeHtml(inicio)}<br>
      ${fim ? `<strong>Fim:</strong> ${escapeHtml(fim)}` : ""}
    </div>
    ${props.comment ? `
      <div class="modal-info">
        <strong><i class="fas fa-comment"></i> Comentario:</strong>
        ${escapeHtml(props.comment)}
      </div>
    ` : ""}
    <div class="modal-info">
      <strong><i class="fas fa-hashtag"></i> ID da Reserva:</strong> ${escapeHtml(props.id)}<br>
      <strong><i class="fas fa-tag"></i> ID do Item:</strong> ${escapeHtml(props.itemId)}
    </div>
  `;
}

function mostrarModal(info) {
  const modal = getElement("eventModal");
  if (!modal) {
    return;
  }

  preencherModal(info.event);
  modal.style.display = "block";
  modal.setAttribute("aria-hidden", "false");
}

function fecharModal() {
  const modal = getElement("eventModal");
  if (!modal) {
    return;
  }

  modal.style.display = "none";
  modal.setAttribute("aria-hidden", "true");
}

function ajustarCalendarioVisivel() {
  const redimensionar = () => {
    if (!popupCalendarioAberto() || !state.calendar) {
      return;
    }

    state.calendar.updateSize();
    window.dispatchEvent(new Event("resize"));
  };

  window.requestAnimationFrame(() => {
    redimensionar();
    window.requestAnimationFrame(redimensionar);
  });

  window.setTimeout(redimensionar, 120);
}

function abrirCalendarioPopup() {
  const popup = getElement("calendarPopup");
  const openButton = getElement("openCalendarButton");
  const closeButton = getElement("closeCalendarButton");
  if (!popup || !openButton) {
    return;
  }

  state.lastFocusedElement = document.activeElement instanceof HTMLElement
    ? document.activeElement
    : openButton;

  popup.classList.add("is-open");
  popup.setAttribute("aria-hidden", "false");
  openButton.setAttribute("aria-expanded", "true");
  document.body.classList.add("popup-open");
  closeButton?.focus();

  if (!state.calendarLoaded) {
    montarCalendario();
    return;
  }

  state.calendar?.render();
  ajustarCalendarioVisivel();
}

function fecharCalendarioPopup() {
  const popup = getElement("calendarPopup");
  const openButton = getElement("openCalendarButton");
  if (!popup || !openButton) {
    return;
  }

  fecharModal();
  popup.classList.remove("is-open");
  popup.setAttribute("aria-hidden", "true");
  openButton.setAttribute("aria-expanded", "false");
  document.body.classList.remove("popup-open");
  (state.lastFocusedElement || openButton)?.focus?.();
}

function criarCalendario(calendarEl, eventos) {
  state.calendar = new FullCalendar.Calendar(calendarEl, {
    initialView: "timeGridWeek",
    locale: "pt-br",
    headerToolbar: {
      left: "prev,next today",
      center: "title",
      right: "dayGridMonth,timeGridWeek,timeGridDay"
    },
    buttonText: {
      today: "Hoje",
      month: "Mes",
      week: "Semana",
      day: "Dia"
    },
    slotMinTime: "06:00:00",
    slotMaxTime: "23:00:00",
    slotDuration: "01:00:00",
    slotLabelInterval: "01:00",
    slotLabelFormat: {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false
    },
    allDaySlot: false,
    height: "100%",
    expandRows: true,
    handleWindowResize: true,
    eventDisplay: "block",
    dayMaxEvents: 6,
    dayMaxEventRows: 6,
    eventMaxStack: 4,
    slotEventOverlap: false,
    eventOverlap: true,
    selectOverlap: true,
    events: eventos,
    eventClick: mostrarModal,
    moreLinkText(num) {
      return `+${num} mais`;
    },
    eventTimeFormat: {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false
    },
    eventDidMount(info) {
      const inicio = formatarDataHora(info.event.start);
      const fim = info.event.end ? formatarDataHora(info.event.end) : "N/A";
      info.el.title = `${info.event.title}\nInicio: ${inicio}\nFim: ${fim}`;

      if (state.calendar?.view.type === "dayGridMonth") {
        const titleEl = info.el.querySelector(".fc-event-title");
        if (titleEl && info.event.start) {
          const hora = new Intl.DateTimeFormat("pt-BR", {
            hour: "2-digit",
            minute: "2-digit"
          }).format(info.event.start);
          titleEl.textContent = `${hora} - ${info.event.title}`;
        }
      }
    },
    eventOrder(a, b) {
      return a.start - b.start;
    },
    moreLinkClick(info) {
      state.calendar.gotoDate(info.date);
      if (state.calendar.view.type !== "timeGridDay") {
        state.calendar.changeView("timeGridDay");
      }
      return false;
    }
  });

  state.calendar.render();
}

function configurarLegenda() {
  document.querySelectorAll(".legend-item").forEach((item) => {
    const filter = item.dataset.filter;
    if (!filter) {
      return;
    }

    item.addEventListener("click", () => {
      setFilter(filter);
    });

    item.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") {
        return;
      }

      event.preventDefault();
      setFilter(filter);
    });
  });

  sincronizarLegenda();
}

function configurarModal() {
  const closeButton = getElement("modalCloseButton");
  if (closeButton) {
    closeButton.addEventListener("click", fecharModal);
  }

  window.addEventListener("click", (event) => {
    const modal = getElement("eventModal");
    if (event.target === modal) {
      fecharModal();
    }
  });

  window.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") {
      return;
    }

    const modal = getElement("eventModal");
    if (modal?.style.display === "block") {
      fecharModal();
      return;
    }

    if (popupCalendarioAberto()) {
      fecharCalendarioPopup();
    }
  });
}

function configurarPopupCalendario() {
  const popup = getElement("calendarPopup");
  const openButton = getElement("openCalendarButton");
  const closeButton = getElement("closeCalendarButton");
  if (!popup || !openButton || !closeButton) {
    return;
  }

  openButton.addEventListener("click", abrirCalendarioPopup);
  closeButton.addEventListener("click", fecharCalendarioPopup);

  popup.addEventListener("click", (event) => {
    if (event.target === popup) {
      fecharCalendarioPopup();
    }
  });
}

function configurarBotaoManual() {
  const manualButton = getElement("manualButton");
  if (!manualButton) {
    return;
  }

  manualButton.addEventListener("click", abrirManual);
}

async function montarCalendario() {
  const calendarEl = getElement("calendar");
  if (!calendarEl || state.calendarLoading) {
    return;
  }

  try {
    state.calendarLoading = true;
    atualizarStatus("loading", "Carregando reservas...");
    calendarEl.innerHTML = `
      <div class="loading-spinner">
        <div class="spinner"></div>
        <p>Carregando reservas...</p>
      </div>
    `;

    const sessionToken = await iniciarSessao();
    const reservas = await buscarTodasAsReservas(sessionToken);
    const eventos = await Promise.all(
      reservas.map((reserva) => transformarReservaEmEvento(reserva, sessionToken))
    );

    state.eventos = eventos;
    calendarEl.innerHTML = "";
    criarCalendario(calendarEl, eventos);
    state.calendarLoaded = true;
    ajustarCalendarioVisivel();
    atualizarStatus("success", `${eventos.length} reserva(s) carregada(s)`);
  } catch (error) {
    console.error("Erro ao montar calendario:", error);
    state.calendarLoaded = false;
    calendarEl.innerHTML = `
      <div class="error-message">
        <i class="fas fa-exclamation-triangle"></i>
        <h3>Erro ao carregar reservas</h3>
        <p>Falha ao conectar com o GLPI. Verifique a conexao e tente novamente.</p>
        <small>${escapeHtml(error.message)}</small>
      </div>
    `;
    atualizarStatus("error", "Erro ao carregar reservas");
  } finally {
    state.calendarLoading = false;
  }
}

window.toggleFilter = toggleFilter;
window.fecharModal = fecharModal;

document.addEventListener("DOMContentLoaded", () => {
  configurarLegenda();
  configurarModal();
  configurarPopupCalendario();
  configurarBotaoManual();
});
