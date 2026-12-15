const menuToggle = document.querySelector('.menu-toggle');
const mainNav = document.querySelector('.main-nav');
if (menuToggle && mainNav) {
  menuToggle.addEventListener('click', () => {
    const open = mainNav.classList.toggle('open');
    menuToggle.setAttribute('aria-expanded', String(open));
  });
  mainNav.querySelectorAll('a').forEach(link => link.addEventListener('click', () => {
    mainNav.classList.remove('open');
    menuToggle.setAttribute('aria-expanded', 'false');
  }));
}
const year = document.querySelector('#year');
if (year) year.textContent = new Date().getFullYear();
const enquiryForm = document.querySelector('#enquiry-form');
if (enquiryForm) {
  const formMessage = document.querySelector('#form-message');
  const successToast = document.querySelector('#success-toast');
  const successToastTitle = document.querySelector('#success-toast-title');
  const successToastMessage = document.querySelector('#success-toast-message');
  const quantitySelect = enquiryForm.querySelector('#quantity');
  const quantityMoreField = enquiryForm.querySelector('#quantity-more-field');
  const quantityMoreInput = enquiryForm.querySelector('#quantity-more-litres');
  const dailyRequirement = enquiryForm.querySelector('#daily-milk-requirement-litres');
  const phoneInput = enquiryForm.querySelector('[name="phone"]');
  const submitButton = enquiryForm.querySelector('.button');
  const endpoint = 'https://script.google.com/macros/s/AKfycbxxabQqaDocjzPrCD7LmrW8QT-lq5qTnUklfgsPTvh9roh2UqfBiMDiR9VT5bCcebEzIQ/exec';
  let submitting = false;
  let toastTimer;
  const updateQuantity = () => {
    const exact = quantitySelect.value === 'more';
    quantityMoreField.hidden = !exact;
    quantityMoreInput.required = exact;
    dailyRequirement.value = exact ? quantityMoreInput.value : quantitySelect.value;
  };
  quantitySelect.addEventListener('change', updateQuantity);
  quantityMoreInput.addEventListener('input', updateQuantity);
  phoneInput.addEventListener('input', () => phoneInput.setCustomValidity(''));
  const showToast = () => {
    clearTimeout(toastTimer);
    successToastTitle.textContent = document.documentElement.dataset.successTitle;
    successToastMessage.textContent = document.documentElement.dataset.successMessage;
    successToast.setAttribute('aria-hidden', 'false');
    successToast.classList.add('is-visible');
    toastTimer = window.setTimeout(() => {
      successToast.classList.remove('is-visible');
      successToast.setAttribute('aria-hidden', 'true');
    }, 4200);
  };
  enquiryForm.addEventListener('submit', event => {
    event.preventDefault();
    updateQuantity();
    let phoneDigits = phoneInput.value.replace(/\D/g, '');
    if (phoneDigits.length === 12 && phoneDigits.startsWith('91')) phoneDigits = phoneDigits.slice(2);
    phoneInput.setCustomValidity(phoneDigits.length === 10 && /^[6-9]/.test(phoneDigits) ? '' : document.documentElement.dataset.invalidPhone);
    if (!enquiryForm.reportValidity() || submitting) return;
    if (!endpoint.startsWith('https://script.google.com/macros/s/')) {
      formMessage.textContent = document.documentElement.dataset.unavailable;
      return;
    }
    submitting = true;
    submitButton.disabled = true;
    submitButton.setAttribute('aria-busy', 'true');
    formMessage.textContent = document.documentElement.dataset.sending;
    formMessage.classList.add('form-status');
    const requestId = window.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const requestField = document.createElement('input');
    requestField.type = 'hidden';
    requestField.name = 'requestId';
    requestField.value = requestId;
    enquiryForm.appendChild(requestField);
    const frameName = `bam-enquiry-${requestId.replace(/[^a-zA-Z0-9]/g, '')}`;
    const responseFrame = document.createElement('iframe');
    responseFrame.name = frameName;
    responseFrame.title = 'Enquiry response';
    responseFrame.hidden = true;
    document.body.appendChild(responseFrame);
    enquiryForm.target = frameName;
    enquiryForm.method = 'POST';
    enquiryForm.action = endpoint;
    let finished = false;
    let timeoutId;
    const finish = (success, message) => {
      if (finished) return;
      finished = true;
      clearTimeout(timeoutId);
      window.removeEventListener('message', onMessage);
      submitting = false;
      submitButton.disabled = false;
      submitButton.removeAttribute('aria-busy');
      requestField.remove();
      responseFrame.remove();
      enquiryForm.removeAttribute('target');
      if (success) {
        enquiryForm.reset();
        updateQuantity();
        formMessage.textContent = document.documentElement.dataset.submittedNote || document.documentElement.dataset.successMessage;
        formMessage.classList.remove('form-status');
        showToast();
      } else {
        formMessage.textContent = message || document.documentElement.dataset.failed;
      }
    };
    const onMessage = event => {
      const trusted = event.origin === 'https://script.google.com' || event.origin.endsWith('.googleusercontent.com');
      const result = event.data;
      if (!trusted || !result || result.type !== 'BAM_ENQUIRY_RESULT' || result.requestId !== requestId) return;
      finish(Boolean(result.success), result.message);
    };
    window.addEventListener('message', onMessage);
    timeoutId = window.setTimeout(() => finish(false, document.documentElement.dataset.unconfirmed), 20000);
    enquiryForm.submit();
  });
  updateQuantity();
}
