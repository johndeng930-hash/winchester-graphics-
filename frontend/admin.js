"use strict";

(function () {
  var tokenKey = "wg_access_token_v1";
  var loginForm = document.getElementById("adminLogin");
  var dashboard = document.getElementById("adminDashboard");
  var message = document.getElementById("adminMessage");

  function request(path, options) {
    options = options || {};
    options.headers = Object.assign({ "Content-Type": "application/json" }, options.headers || {});
    var token = localStorage.getItem(tokenKey);
    if (token) options.headers.Authorization = "Bearer " + token;
    return fetch("/api" + path, options).then(function (response) {
      return response.json().catch(function () { return {}; }).then(function (body) {
        if (!response.ok) throw new Error(body.error || "Request failed.");
        return body;
      });
    });
  }

  function notify(text, isError) {
    message.textContent = text;
    message.classList.toggle("is-error", !!isError);
  }

  function element(tag, text, className) {
    var node = document.createElement(tag);
    if (text != null) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function loadProducts() {
    return request("/admin/products").then(function (data) {
      var host = document.getElementById("adminProducts");
      host.replaceChildren();
      data.products.forEach(function (product) {
        var row = element("div", null, "admin-row");
        var info = element("div");
        info.appendChild(element("strong", product.name));
        info.appendChild(element("small", product.id + " · " + product.category + " · Kshs. " + product.price));
        var edit = element("button", "Edit", "btn btn-clear");
        edit.type = "button";
        edit.addEventListener("click", function () {
          document.getElementById("productJson").value = JSON.stringify(product, null, 2);
          document.getElementById("productJson").focus();
        });
        var archive = element("button", "Archive", "btn btn-clear");
        archive.type = "button";
        archive.addEventListener("click", function () {
          if (!window.confirm("Archive " + product.name + "?")) return;
          request("/admin/products/" + encodeURIComponent(product.id), { method: "DELETE" })
            .then(loadProducts).then(function () { notify("Product archived."); })
            .catch(function (error) { notify(error.message, true); });
        });
        row.appendChild(info);
        row.appendChild(edit);
        row.appendChild(archive);
        host.appendChild(row);
      });
    });
  }

  function loadOrders() {
    return request("/admin/orders").then(function (data) {
      var host = document.getElementById("adminOrders");
      host.replaceChildren();
      if (!data.orders.length) {
        host.appendChild(element("p", "No orders yet."));
        return;
      }
      data.orders.forEach(function (order) {
        var row = element("article", null, "admin-order");
        row.appendChild(element("h3", "Order #" + order.id + " · Kshs. " + Number(order.total).toLocaleString()));
        row.appendChild(element("p", order.customer_name + " · " + order.customer_phone + " · " + order.delivery_town));
        row.appendChild(element("p", order.items.map(function (item) {
          return item.quantity + " × " + item.name + " (" + item.size + ", " + item.color + ")";
        }).join("; ")));
        var status = document.createElement("select");
        ["pending", "confirmed", "fulfilled", "cancelled"].forEach(function (value) {
          var option = element("option", value);
          option.value = value;
          option.selected = value === order.status;
          status.appendChild(option);
        });
        status.addEventListener("change", function () {
          request("/admin/orders/" + order.id, {
            method: "PATCH",
            body: JSON.stringify({ status: status.value })
          }).then(function () { notify("Order status updated."); })
            .catch(function (error) { notify(error.message, true); });
        });
        row.appendChild(status);
        host.appendChild(row);
      });
    });
  }

  function refresh() {
    return Promise.all([loadProducts(), loadOrders()]);
  }

  loginForm.addEventListener("submit", function (event) {
    event.preventDefault();
    var values = new FormData(loginForm);
    request("/auth/login", {
      method: "POST",
      body: JSON.stringify({ email: values.get("email"), password: values.get("password") })
    }).then(function (data) {
      localStorage.setItem(tokenKey, data.token);
      if (data.user.role !== "admin") throw new Error("This account is not an administrator.");
      dashboard.hidden = false;
      notify("Signed in as " + data.user.email + ".");
      return refresh();
    }).catch(function (error) {
      dashboard.hidden = true;
      notify(error.message, true);
    });
  });

  document.getElementById("bootstrapAdmin").addEventListener("submit", function (event) {
    event.preventDefault();
    var values = new FormData(event.currentTarget);
    request("/admin/bootstrap", {
      method: "POST",
      body: JSON.stringify({
        email: values.get("email"),
        bootstrapToken: values.get("bootstrapToken")
      })
    }).then(function () {
      localStorage.removeItem(tokenKey);
      notify("Administrator access enabled. Sign in again to continue.");
    }).catch(function (error) { notify(error.message, true); });
  });

  document.getElementById("productForm").addEventListener("submit", function (event) {
    event.preventDefault();
    var product;
    try { product = JSON.parse(document.getElementById("productJson").value); }
    catch (error) { notify("Product JSON is invalid.", true); return; }
    request("/admin/products/" + encodeURIComponent(product.id || ""), {
      method: "PUT",
      body: JSON.stringify(product)
    }).then(function () {
      notify("Product saved.");
      return loadProducts();
    }).catch(function (error) { notify(error.message, true); });
  });
})();
