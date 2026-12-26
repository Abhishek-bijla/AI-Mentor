import { Component, type ReactNode } from "react";
import { reportError } from "../lib/report";

/** Keeps one broken screen from taking the whole app down. */
export class ErrorBoundary extends Component<{ children: ReactNode; whole?: boolean }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error) { reportError(error); }
  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    // A screen whose file couldn't be loaded stays failed until the page is loaded again.
    const missing = /dynamically imported module|Failed to fetch|Importing a module/i.test(error.message);
    return (
      <div className="page" role="alert" data-testid="screen-error">
        <h1>{this.props.whole ? "MentorOS stopped working" : "This screen stopped working"}</h1>
        <p>Your saved work is safe. {missing ? "Part of the app couldn't be loaded." : "The problem was noted on this computer, under Settings, Health."}</p>
        <div className="row">
          {missing || this.props.whole ? null : <button type="button" className="primary" onClick={() => this.setState({ error: null })}>Try again</button>}
          <button type="button" className={missing || this.props.whole ? "primary" : ""} onClick={() => location.reload()}>Reload the app</button>
        </div>
      </div>
    );
  }
}
