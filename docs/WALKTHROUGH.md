# Two-minute walkthrough

Everything here works with Wi-Fi off. The first answer after starting takes longest, because the model has to load.

1. **Start the app.** In the project folder run `powershell -NoProfile -ExecutionPolicy RemoteSigned -File scripts\start.ps1`, then open http://127.0.0.1:8765.
2. **Ask something.** On Learn, type "What is recursion?" and press Ask. The whole answer appears first, then it is read aloud. Use the bar at the bottom to pause or change the speed.
3. **Use a button under the answer.** In Tutor chat, press *Quiz me* or *In Hindi*.
4. **Open a lesson.** On Learn, press *Try a sample lesson*. Step forward and watch the table change, then solve one problem. Only solved problems count as learned.
5. **Try a tool.** Open Tools, then *Graph* or *Calculator*. These answer at once because they do not use the model.
6. **See your progress.** Open Progress. Every number there is counted from your own saved work.
7. **Stop the app.** Close the window that `start.ps1` opened. Your work is still there the next time.
