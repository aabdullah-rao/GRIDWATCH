import { useLayoutEffect, useRef } from 'react';

export default function Modal({ trigger, onClose, children, ...props }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    dialog.querySelector('[aria-selected="true"]')?.focus();
    return () => {
      dialog.close();
      trigger.focus();
    };
  }, [trigger]);

  function handleKey(event) {
    if (event.key === 'Escape') event.stopPropagation();
    if (event.key !== 'Tab') return;
    const controls = [...ref.current.querySelectorAll('button, input, select, textarea')]
      .filter(node => node.tabIndex >= 0 && !node.disabled && node.getClientRects().length);
    const first = controls[0];
    const last = controls.at(-1);
    if (event.target === (event.shiftKey ? first : last)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
  }

  return (
    <dialog {...props} ref={ref} onKeyDown={handleKey} onCancel={onClose}>
      {children}
    </dialog>
  );
}
