part of 'local_benefits.dart';

class _F {
  final String key, label, kind, initial;
  final String? hint;
  final int max;
  final List<String>? options;
  final bool optional;
  const _F(
    this.key,
    this.label, {
    this.kind = 'text',
    this.hint,
    this.initial = '',
    this.options,
    this.max = 120,
    this.optional = false,
  });
}

extension _Input on _LocalState {
  Future<LocalRow?> form(
    String title,
    List<_F> fields,
    String submit, {
    String? note,
  }) async {
    if (!mounted || busy || !valid) return null;
    return showModalBottomSheet<LocalRow>(
      context: context,
      useSafeArea: true,
      isScrollControlled: true,
      showDragHandle: true,
      backgroundColor: Colors.white,
      builder: (ctx) => _EntryForm(title, fields, submit, note),
    );
  }
}

class _EntryForm extends StatefulWidget {
  final String title, submit;
  final String? note;
  final List<_F> fields;
  const _EntryForm(this.title, this.fields, this.submit, this.note);
  @override
  State<_EntryForm> createState() => _EntryState();
}

class _EntryState extends State<_EntryForm> {
  final key = GlobalKey<FormState>();
  late final inputs = {
    for (final f in widget.fields)
      f.key: TextEditingController(
        text: f.initial.isEmpty && f.options != null
            ? f.options!.first
            : f.initial,
      ),
  };
  final LocalRow values = {};
  @override
  void dispose() {
    for (final c in inputs.values) {
      c.dispose();
    }
    super.dispose();
  }

  String? validate(_F f, String? s) {
    final text = s?.trim() ?? '';
    if (text.isEmpty) {
      if (!f.optional) return 'Enter ${f.label.toLowerCase()}';
      values[f.key] = null;
      return null;
    }
    dynamic v = text;
    if (f.kind == 'money' || f.kind == 'price') {
      final cents = localCents(text);
      if (cents == null || f.kind == 'money' && cents == 0)
        return 'Enter a rand amount up to R50 000';
      v = cents;
    } else if (f.kind == 'threshold') {
      final n = int.tryParse(text);
      if (n == null || n < 0 || n > 9999) return 'Enter a number from 0 to 9999';
      v = n;
    } else if (f.kind == 'number') {
      final n = int.tryParse(text);
      if (n == null || n < 1 || n > 1000000)
        return 'Enter a positive whole number';
      v = n;
    } else if (f.kind == 'time') {
      final parts = text.split(':');
      if (parts.length != 2) return 'Choose a time';
      v = int.parse(parts[0]) * 60 + int.parse(parts[1]);
    } else if (f.kind == 'birthday') {
      final date = DateTime.tryParse('2000-$text');
      if (date == null || date.toIso8601String().substring(5, 10) != text)
        return 'Use MM-DD, for example 09-23';
    }
    values[f.key] = v;
    return null;
  }

  Future<void> pick(_F f) async {
    if (f.kind == 'time') {
      final time = await showTimePicker(
        context: context,
        initialTime: const TimeOfDay(hour: 9, minute: 0),
      );
      if (mounted && time != null)
        inputs[f.key]!.text = _hhmm(time.hour * 60 + time.minute);
    } else {
      final today = saTime(DateTime.now());
      final when = await showDatePicker(
        context: context,
        firstDate: DateTime(today.year, today.month, today.day),
        lastDate: DateTime(today.year + 30),
        initialDate: DateTime(today.year, today.month, today.day),
      );
      if (mounted && when != null)
        inputs[f.key]!.text = when.toIso8601String().substring(0, 10);
    }
  }

  Widget input(_F f) {
    final c = inputs[f.key]!;
    final pickable = ['date', 'time'].contains(f.kind);
    final decoration = InputDecoration(
      labelText: f.label,
      hintText: f.hint,
      border: const OutlineInputBorder(),
      counterText: '',
      suffixIcon: pickable ? const Icon(Icons.expand_more) : null,
    );
    if (f.options != null)
      return DropdownButtonFormField<String>(
        initialValue: c.text,
        isExpanded: true,
        decoration: decoration,
        items: [
          for (final v in f.options!)
            DropdownMenuItem(value: v, child: Text(v)),
        ],
        onChanged: (v) => c.text = v!,
        validator: (s) => validate(f, s),
      );
    return TextFormField(
      key: ValueKey('field-${f.key}'),
      controller: c,
      maxLength: f.max,
      decoration: decoration,
      validator: (s) => validate(f, s),
      readOnly: pickable,
      onTap: pickable ? () => pick(f) : null,
      keyboardType: ['money', 'price', 'number', 'threshold'].contains(f.kind)
          ? TextInputType.numberWithOptions(decimal: f.kind != 'number')
          : TextInputType.text,
    );
  }

  @override
  Widget build(BuildContext context) => SingleChildScrollView(
    padding: EdgeInsets.fromLTRB(
      20,
      0,
      20,
      MediaQuery.viewInsetsOf(context).bottom + 32,
    ),
    child: Form(
      key: key,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        mainAxisSize: MainAxisSize.min,
        children: [
          _heading(widget.title, widget.note),
          for (final f in widget.fields)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 7),
              child: input(f),
            ),
          const SizedBox(height: 10),
          FilledButton(
            onPressed: () {
              if (key.currentState!.validate()) Navigator.pop(context, values);
            },
            child: Text(widget.submit),
          ),
        ],
      ),
    ),
  );
}

class _StatusVideo extends StatefulWidget {
  final Uri uri;
  const _StatusVideo(this.uri);
  @override
  State<_StatusVideo> createState() => _VideoState();
}

class _VideoState extends State<_StatusVideo> {
  late final controller = VideoPlayerController.networkUrl(widget.uri);
  bool ready = false, failed = false;
  @override
  void initState() {
    super.initState();
    unawaited(init());
  }

  Future<void> init() async {
    try {
      await controller.initialize();
      if (mounted) setState(() => ready = true);
    } catch (_) {
      if (mounted) setState(() => failed = true);
    }
  }

  @override
  void dispose() {
    unawaited(controller.dispose());
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => failed
      ? const Text('Video unavailable')
      : !ready
      ? const LinearProgressIndicator()
      : Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            AspectRatio(
              aspectRatio: controller.value.aspectRatio,
              child: VideoPlayer(controller),
            ),
            ValueListenableBuilder(
              valueListenable: controller,
              builder: (_, v, child) => IconButton(
                tooltip: v.isPlaying ? 'Pause' : 'Play',
                onPressed: () =>
                    v.isPlaying ? controller.pause() : controller.play(),
                icon: Icon(v.isPlaying ? Icons.pause : Icons.play_arrow),
              ),
            ),
          ],
        );
}
