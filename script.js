document.addEventListener("DOMContentLoaded", () => {
  document.querySelectorAll("a.transition").forEach(link => {
    link.addEventListener("click", function(e) {
      e.preventDefault();
      document.body.classList.add("fade-out");
      setTimeout(() => {
        window.location = this.href;
      }, 500); // match CSS transition
    });
  });
});