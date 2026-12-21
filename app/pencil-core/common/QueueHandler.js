function QueueHandler(delay) {
    this.delay = delay || 0;
    this.tasks = [];
    this.running = false;
}
QueueHandler.prototype.submit = function (task) {
    this.tasks.push(task);

    if (!this.running) this.runNext();
};

QueueHandler.prototype.clear = function () {
    this.tasks = [];
};

QueueHandler.prototype.runNext = function () {
    this.running = this.tasks.length > 0;
    if (!this.running) return;

    const task = this.tasks.shift();
    let finished = false;
    const finish = () => {
        if (finished) return;
        finished = true;
        setTimeout(() => this.runNext(), this.delay);
    };

    try {
        task(finish);
    } catch (e) {
        finish();
        throw e;
    }
};

module.exports = QueueHandler;
