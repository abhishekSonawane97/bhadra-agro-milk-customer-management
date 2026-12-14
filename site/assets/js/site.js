const menuToggle = document.querySelector('.menu-toggle');
const mainNav = document.querySelector('.main-nav');
const enquiryForm = document.querySelector('#enquiry-form');
const formMessage = document.querySelector('#form-message');
const successToast = document.querySelector('#success-toast');
const successToastTitle = document.querySelector('#success-toast-title');
const successToastMessage = document.querySelector('#success-toast-message');

menuToggle.addEventListener('click', () => {
  const isOpen = mainNav.classList.toggle('open');
  menuToggle.setAttribute('aria-expanded', String(isOpen));
});

mainNav.querySelectorAll('a').forEach(link => {
  link.addEventListener('click', () => {
    mainNav.classList.remove('open');
    menuToggle.setAttribute('aria-expanded', 'false');
  });
});

const revealObserver = new IntersectionObserver(entries => {
  entries.forEach(entry => {
    if (entry.isIntersecting) {
      entry.target.classList.add('is-visible');
      revealObserver.unobserve(entry.target);
    }
  });
}, { threshold: 0.12 });

document.querySelectorAll('.reveal').forEach(element => revealObserver.observe(element));

document.querySelector('#year').textContent = new Date().getFullYear();

const quantitySelect = document.querySelector('#quantity');
const quantityMoreField = document.querySelector('#quantity-more-field');
const quantityMoreInput = document.querySelector('#quantity-more-litres');
const dailyMilkRequirementInput = document.querySelector('#daily-milk-requirement-litres');

function updateMilkQuantity() {
  const requiresExactAmount = quantitySelect.value === 'more';
  quantityMoreField.hidden = !requiresExactAmount;
  quantityMoreInput.required = requiresExactAmount;
  if (requiresExactAmount) {
    dailyMilkRequirementInput.value = quantityMoreInput.value;
  } else {
    quantityMoreInput.value = '';
    dailyMilkRequirementInput.value = quantitySelect.value;
  }
}

quantitySelect.addEventListener('change', updateMilkQuantity);
quantityMoreInput.addEventListener('input', updateMilkQuantity);

let enquirySubmitting = false;
let successToastTimer;
const APPS_SCRIPT_ENDPOINT = 'https://script.google.com/macros/s/AKfycbxxabQqaDocjzPrCD7LmrW8QT-lq5qTnUklfgsPTvh9roh2UqfBiMDiR9VT5bCcebEzIQ/exec';
const submitButton = enquiryForm.querySelector('.submit-button');

function showSuccessToast() {
  window.clearTimeout(successToastTimer);
  successToastTitle.textContent = document.documentElement.dataset.successTitle;
  successToastMessage.textContent = document.documentElement.dataset.successMessage;
  successToast.setAttribute('aria-hidden', 'false');
  successToast.classList.add('is-visible');
  successToastTimer = window.setTimeout(() => {
    successToast.classList.remove('is-visible');
    successToast.setAttribute('aria-hidden', 'true');
  }, 4000);
}

enquiryForm.addEventListener('submit', event => {
  event.preventDefault();
  updateMilkQuantity();
  if (!enquiryForm.reportValidity()) return;
  if (!APPS_SCRIPT_ENDPOINT.startsWith('https://script.google.com/macros/s/')) {
    formMessage.textContent = document.documentElement.dataset.unavailable;
    formMessage.classList.add('form-status');
    return;
  }
  if (enquirySubmitting) return;

  enquirySubmitting = true;
  submitButton.disabled = true;
  submitButton.setAttribute('aria-busy', 'true');
  formMessage.textContent = document.documentElement.dataset.sending;
  formMessage.classList.add('form-status');

  const requestId = window.crypto && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const requestField = document.createElement('input');
  requestField.type = 'hidden';
  requestField.name = 'requestId';
  requestField.value = requestId;
  enquiryForm.appendChild(requestField);

  const frameName = `bam-enquiry-${requestId.replace(/[^a-zA-Z0-9]/g, '')}`;
  const responseFrame = document.createElement('iframe');
  responseFrame.name = frameName;
  responseFrame.title = 'Enquiry submission response';
  responseFrame.hidden = true;
  document.body.appendChild(responseFrame);
  enquiryForm.target = frameName;
  enquiryForm.method = 'POST';
  enquiryForm.action = APPS_SCRIPT_ENDPOINT;

  let finished = false;
  const finish = (success, message) => {
    if (finished) return;
    finished = true;
    clearTimeout(timeoutId);
    window.removeEventListener('message', onMessage);
    enquirySubmitting = false;
    submitButton.disabled = false;
    submitButton.removeAttribute('aria-busy');
    requestField.remove();
    responseFrame.remove();
    enquiryForm.removeAttribute('target');
    if (success) {
      enquiryForm.reset();
      updateMilkQuantity();
      formMessage.textContent = document.documentElement.dataset.submittedNote;
      formMessage.classList.remove('form-status');
      showSuccessToast();
    } else {
      formMessage.textContent = message || document.documentElement.dataset.failed;
    }
  };
  const onMessage = event => {
    const trustedGoogleOrigin = event.origin === 'https://script.google.com' || event.origin.endsWith('.googleusercontent.com');
    const result = event.data;
    if (!trustedGoogleOrigin || !result || result.type !== 'BAM_ENQUIRY_RESULT' || result.requestId !== requestId) return;
    finish(Boolean(result.success), result.message);
  };
  window.addEventListener('message', onMessage);
  const timeoutId = window.setTimeout(() => finish(false, document.documentElement.dataset.unconfirmed), 20000);
  enquiryForm.submit();
});
