(function () {
  "use strict";

  const trackEvent = (eventName, payload = {}) => {
    window.dataLayer = window.dataLayer || [];
    window.dataLayer.push({ event: eventName, ...payload });

    if (window.posthog && typeof window.posthog.capture === "function") {
      window.posthog.capture(eventName, payload);
    }

    window.dispatchEvent(new CustomEvent("apf:track", { detail: { eventName, payload } }));
  };

  window.APFAnalytics = { trackEvent };

  const menuToggle = document.querySelector("[data-menu-toggle]");
  const mobileMenu = document.querySelector("[data-mobile-menu]");

  const setMenuOpen = (isOpen) => {
    if (!menuToggle || !mobileMenu) return;
    menuToggle.setAttribute("aria-expanded", String(isOpen));
    menuToggle.setAttribute("aria-label", isOpen ? "Close menu" : "Open menu");
    mobileMenu.classList.toggle("is-open", isOpen);
    document.body.classList.toggle("menu-open", isOpen);
  };

  if (menuToggle && mobileMenu) {
    menuToggle.addEventListener("click", () => {
      const isOpen = menuToggle.getAttribute("aria-expanded") === "true";
      setMenuOpen(!isOpen);
    });

    mobileMenu.querySelectorAll("a").forEach((link) => {
      link.addEventListener("click", () => setMenuOpen(false));
    });

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") setMenuOpen(false);
    });
  }

  document.querySelectorAll("[data-track]").forEach((element) => {
    element.addEventListener("click", () => {
      trackEvent(element.dataset.track, {
        label: element.textContent.trim(),
        target: element.getAttribute("href") || null,
      });
    });
  });

  const supportsIntersectionObserver = "IntersectionObserver" in window;
  const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const isSmallViewport = window.matchMedia("(max-width: 640px)").matches;
  const shouldAnimateReveals = supportsIntersectionObserver && !prefersReducedMotion && !isSmallViewport;

  if (shouldAnimateReveals) {
    const revealObserver = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add("is-visible");
            revealObserver.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.16 }
    );

    document.querySelectorAll(".reveal").forEach((element) => revealObserver.observe(element));

    const workflowTimeline = document.querySelector("[data-timeline]");
    if (workflowTimeline) {
      const timelineObserver = new IntersectionObserver(
        ([entry]) => {
          if (entry.isIntersecting) {
            workflowTimeline.classList.add("is-active");
            timelineObserver.disconnect();
          }
        },
        { threshold: 0.34 }
      );
      timelineObserver.observe(workflowTimeline);
    }

    document.querySelectorAll("[data-observe-event]").forEach((section) => {
      const eventName = section.dataset.observeEvent;
      const sectionObserver = new IntersectionObserver(
        ([entry]) => {
          if (entry.isIntersecting) {
            trackEvent(eventName);
            sectionObserver.disconnect();
          }
        },
        { threshold: 0.45 }
      );
      sectionObserver.observe(section);
    });
  } else {
    document.querySelectorAll(".reveal").forEach((element) => element.classList.add("is-visible"));
    document.querySelector("[data-timeline]")?.classList.add("is-active");
  }

  if (window.matchMedia("(hover: hover)").matches) {
    document.querySelectorAll(".agent-card").forEach((card) => {
      let tracked = false;
      card.addEventListener("mouseenter", () => {
        if (tracked) return;
        tracked = true;
        trackEvent("agent_card_hover", { agent: card.dataset.agent });
      });
    });
  }

  document.querySelectorAll(".use-case-card").forEach((card) => {
    card.addEventListener("click", () => {
      trackEvent("use_case_card_click", { use_case: card.dataset.useCase });
    });
  });

  document.querySelectorAll("details").forEach((details) => {
    details.addEventListener("toggle", () => {
      if (details.open) {
        const question = details.querySelector("summary")?.textContent.trim();
        trackEvent("faq_open", { question });
      }
    });
  });

  const scrollDepths = [25, 50, 75, 100];
  const trackedDepths = new Set();

  const trackScrollDepth = () => {
    const scrollTop = window.scrollY || document.documentElement.scrollTop;
    const documentHeight = document.documentElement.scrollHeight - window.innerHeight;
    if (documentHeight <= 0) return;
    const depth = Math.min(100, Math.round((scrollTop / documentHeight) * 100));

    scrollDepths.forEach((threshold) => {
      if (depth >= threshold && !trackedDepths.has(threshold)) {
        trackedDepths.add(threshold);
        trackEvent("scroll_depth", { depth: threshold });
      }
    });
  };

  let scrollTicking = false;
  const scheduleScrollDepth = () => {
    if (scrollTicking) return;
    scrollTicking = true;
    window.requestAnimationFrame(() => {
      trackScrollDepth();
      scrollTicking = false;
    });
  };

  window.addEventListener("scroll", scheduleScrollDepth, { passive: true });

  if ("requestIdleCallback" in window) {
    window.requestIdleCallback(scheduleScrollDepth, { timeout: 2000 });
  } else {
    window.setTimeout(scheduleScrollDepth, 1200);
  }

  const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  const getErrorMessage = (field) => {
    const label = field.closest("label")?.querySelector("span")?.textContent || "This field";

    if (field.validity.valueMissing) {
      return `${label} is required.`;
    }

    if (field.type === "email" && field.value && !emailPattern.test(field.value)) {
      return "Enter a valid work email.";
    }

    return "";
  };

  const setFieldError = (field, message) => {
    const errorElement = field.closest("label")?.querySelector(".field-error");
    field.setAttribute("aria-invalid", message ? "true" : "false");
    if (errorElement) errorElement.textContent = message;
  };

  const validateForm = (form) => {
    let isValid = true;
    form.querySelectorAll("input, select, textarea").forEach((field) => {
      const message = getErrorMessage(field);
      setFieldError(field, message);
      if (message) isValid = false;
    });
    return isValid;
  };

  const submitNetlifyForm = async (form) => {
    const formData = new FormData(form);

    formData.set("form-name", form.getAttribute("name"));
    formData.set("bot-field", "");

    const response = await fetch("/", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(formData).toString(),
    });

    if (!response.ok) {
      if (response.status === 404) {
        throw new Error("Netlify form is not registered for this deploy. Enable form detection and redeploy the latest files.");
      }

      throw new Error(`Netlify form submission failed with status ${response.status}`);
    }
  };

  document.querySelectorAll("form[data-form]").forEach((form) => {
    let started = false;

    form.querySelectorAll("input, select, textarea").forEach((field) => {
      field.addEventListener("focus", () => {
        if (form.dataset.form === "demo" && !started) {
          started = true;
          trackEvent("demo_form_start");
        }
      });

      field.addEventListener("input", () => {
        if (field.getAttribute("aria-invalid") === "true") {
          setFieldError(field, getErrorMessage(field));
        }
      });

      field.addEventListener("blur", () => {
        setFieldError(field, getErrorMessage(field));
      });
    });

    form.addEventListener("submit", async (event) => {
      event.preventDefault();

      const submitButton = form.querySelector('button[type="submit"]');
      const status = form.querySelector(".form-status");

      if (!validateForm(form)) {
        const firstInvalid = form.querySelector('[aria-invalid="true"]');
        firstInvalid?.focus();
        return;
      }

      trackEvent("demo_form_submit");

      if (submitButton) {
        submitButton.disabled = true;
        submitButton.textContent = "Sending...";
      }
      if (status) status.textContent = "";

      try {
        await submitNetlifyForm(form);

        if (status) {
          status.textContent = "Thanks. We'll review your workflow and contact you to schedule a demo.";
        }

        form.reset();
        form.querySelectorAll("[aria-invalid]").forEach((field) => field.setAttribute("aria-invalid", "false"));
      } catch (error) {
        trackEvent("demo_form_error", { message: error.message });
        if (status) {
          status.textContent = "We couldn't send the form. Please try again or book a call directly.";
        }
      } finally {
        if (submitButton) {
          submitButton.disabled = false;
          submitButton.textContent = submitButton.dataset.defaultText || submitButton.textContent;
        }
      }
    });
  });
})();
