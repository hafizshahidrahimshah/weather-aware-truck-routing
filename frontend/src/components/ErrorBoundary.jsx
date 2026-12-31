import { Component } from "react";

/** Shows a message when a part of the page crashes, instead of a blank page. */
export default class ErrorBoundary extends Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="trip">
        <h1>Something went wrong on this page</h1>
        <p>Reload the page and enter the trip again.</p>
        <button className="quiet" onClick={() => window.location.reload()}>Reload</button>
      </div>
    );
  }
}
