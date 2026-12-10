using System.Diagnostics;
using System.Net;
using System.Net.Mail;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace VersaDoc.Launcher;

internal static class Program
{
    [STAThread]
    private static void Main()
    {
        ApplicationConfiguration.Initialize();
        Application.Run(new LauncherForm());
    }
}

internal sealed class LauncherForm : Form
{
    private readonly Label _status = new();
    private readonly RichTextBox _log = new();
    private readonly Button _retry = new();
    private readonly HttpClient _http = new() { Timeout = TimeSpan.FromSeconds(5) };
    private bool _running;

    public LauncherForm()
    {
        Text = "VersaDoc";
        Width = 760;
        Height = 500;
        MinimumSize = new Size(620, 380);
        StartPosition = FormStartPosition.CenterScreen;
        Font = new Font("Segoe UI", 10);

        _status.Dock = DockStyle.Top;
        _status.Height = 54;
        _status.Padding = new Padding(18, 14, 18, 8);
        _status.Text = "Подготовка к запуску VersaDoc...";
        _status.Font = new Font(Font, FontStyle.Bold);

        _log.Dock = DockStyle.Fill;
        _log.ReadOnly = true;
        _log.BorderStyle = BorderStyle.FixedSingle;
        _log.BackColor = Color.FromArgb(248, 248, 246);
        _log.Font = new Font("Consolas", 9);
        _log.Margin = new Padding(18);

        _retry.Dock = DockStyle.Bottom;
        _retry.Height = 48;
        _retry.Text = "Запустить / повторить";
        _retry.Click += async (_, _) => await StartWorkflowAsync();

        Controls.Add(_log);
        Controls.Add(_retry);
        Controls.Add(_status);
        Shown += async (_, _) => await StartWorkflowAsync();
        FormClosed += (_, _) => _http.Dispose();
    }

    private async Task StartWorkflowAsync()
    {
        if (_running)
        {
            return;
        }

        _running = true;
        _retry.Enabled = false;
        try
        {
            var root = AppContext.BaseDirectory;
            var envPath = Path.Combine(root, ".env");
            if (!File.Exists(envPath))
            {
                using var firstRun = new FirstRunForm();
                if (firstRun.ShowDialog(this) != DialogResult.OK)
                {
                    SetStatus("Первичная настройка отменена.");
                    return;
                }

                WriteFirstRunConfig(envPath, firstRun.Email, firstRun.Password);
            }

            var settings = ReadEnv(envPath);
            Log("Проверяю Docker Desktop...");
            var docker = FindExecutable("docker.exe")
                ?? FindExecutable("docker")
                ?? FindKnownDockerPath();
            var desktop = FindDockerDesktop();
            if (docker is null || desktop is null)
            {
                throw new InvalidOperationException("Docker Desktop не найден. Установите Docker Desktop для Windows и повторите запуск.");
            }

            if (!await IsDockerReadyAsync(docker))
            {
                if (!IsDockerDesktopRunning())
                {
                    Log("Запускаю Docker Desktop...");
                    Process.Start(new ProcessStartInfo(desktop) { UseShellExecute = true });
                }

                SetStatus("Ожидание запуска Docker...");
                await WaitUntilAsync(() => IsDockerReadyAsync(docker), TimeSpan.FromMinutes(4), "движка Docker");
            }
            Log("Docker готов.");

            var compose = await RunCommandAsync(docker, "compose version", root, false);
            if (compose.ExitCode != 0)
            {
                throw new InvalidOperationException("Docker Compose недоступен. Обновите Docker Desktop и повторите запуск.");
            }

            var llmUrl = settings.GetValueOrDefault("LLM_URL", "");
            if (UsesLocalOllama(llmUrl))
            {
                await EnsureOllamaAsync(settings);
            }
            else
            {
                Log("Используется внешний LLM-сервис; локальную Ollama не запускаю.");
            }

            SetStatus("Запуск VersaDoc...");
            Log("Собираю и запускаю контейнеры...");
            var composeResult = await RunCommandAsync(docker, "compose up -d --build", root);
            if (composeResult.ExitCode != 0)
            {
                throw new InvalidOperationException("Не удалось запустить контейнеры. Проверьте конфигурацию Docker и повторите попытку.");
            }

            var port = settings.GetValueOrDefault("HTTP_PORT", "80");
            if (!int.TryParse(port, out var portNumber) || portNumber is < 1 or > 65535)
            {
                throw new InvalidOperationException("HTTP_PORT в .env должен быть числом от 1 до 65535.");
            }

            var healthUrl = $"http://127.0.0.1:{portNumber}/api/v1/health";
            SetStatus("Ожидание готовности приложения...");
            await WaitUntilAsync(() => IsAppHealthyAsync(healthUrl), TimeSpan.FromMinutes(3), "health endpoint VersaDoc");

            var appUrl = $"http://localhost:{portNumber}";
            Log("VersaDoc готов.");
            SetStatus("VersaDoc запущен.");
            Process.Start(new ProcessStartInfo(appUrl) { UseShellExecute = true });
        }
        catch (Exception exception)
        {
            SetStatus("Не удалось запустить VersaDoc.");
            Log("Ошибка: " + exception.Message);
            MessageBox.Show(this, exception.Message, "Запуск VersaDoc", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
        finally
        {
            _running = false;
            _retry.Enabled = true;
        }
    }

    private async Task EnsureOllamaAsync(IReadOnlyDictionary<string, string> settings)
    {
        var ollama = FindExecutable("ollama.exe")
            ?? FindExecutable("ollama")
            ?? FindKnownOllamaPath();
        if (ollama is null)
        {
            throw new InvalidOperationException("В .env настроена локальная Ollama, но Ollama не найдена. Установите Ollama для Windows.");
        }

        var models = await GetOllamaModelsAsync();
        if (models is null)
        {
            Log("Запускаю Ollama...");
            Process.Start(new ProcessStartInfo(ollama, "serve")
            {
                UseShellExecute = false,
                CreateNoWindow = true,
                WindowStyle = ProcessWindowStyle.Hidden
            });
            SetStatus("Ожидание запуска Ollama...");
            await WaitUntilAsync(async () => await GetOllamaModelsAsync() is not null, TimeSpan.FromMinutes(2), "API Ollama");
            models = await GetOllamaModelsAsync()
                ?? throw new InvalidOperationException("API Ollama перестал отвечать после запуска.");
        }

        Log("Ollama готова.");
        var requiredModels = new[]
        {
            settings.GetValueOrDefault("EMBEDDING_MODEL", ""),
            settings.GetValueOrDefault("CHAT_MODEL", "")
        }.Where(name => !string.IsNullOrWhiteSpace(name)).Distinct(StringComparer.OrdinalIgnoreCase);
        var missing = requiredModels.Where(name => !models!.Contains(name, StringComparer.OrdinalIgnoreCase)).ToArray();
        if (missing.Length == 0)
        {
            return;
        }

        Log("Не найдены модели Ollama: " + string.Join(", ", missing));
        var answer = MessageBox.Show(
            this,
            "В Ollama отсутствуют модели:\n" + string.Join("\n", missing) + "\n\nЗагрузить их сейчас? Это может занять время и место на диске.",
            "Модели Ollama",
            MessageBoxButtons.YesNo,
            MessageBoxIcon.Question);
        if (answer != DialogResult.Yes)
        {
            Log("Продолжаю без моделей. Чтобы включить ответы ассистента, загрузите модели командой ollama pull.");
            return;
        }

        foreach (var model in missing)
        {
            SetStatus("Загрузка модели " + model + "...");
            var result = await RunCommandAsync(ollama, "pull " + QuoteArgument(model), AppContext.BaseDirectory);
            if (result.ExitCode != 0)
            {
                throw new InvalidOperationException("Не удалось загрузить модель " + model + ". Проверьте подключение к сети и повторите запуск.");
            }
        }
    }

    private async Task<bool> IsDockerReadyAsync(string docker)
    {
        try
        {
            var result = await RunCommandAsync(docker, "info", AppContext.BaseDirectory, false, TimeSpan.FromSeconds(10));
            return result.ExitCode == 0;
        }
        catch
        {
            return false;
        }
    }

    private async Task<bool> IsAppHealthyAsync(string url)
    {
        try
        {
            using var response = await _http.GetAsync(url);
            if (response.StatusCode != HttpStatusCode.OK)
            {
                return false;
            }

            await using var stream = await response.Content.ReadAsStreamAsync();
            using var document = await JsonDocument.ParseAsync(stream);
            return document.RootElement.TryGetProperty("status", out var status)
                && status.GetString() == "UP";
        }
        catch (HttpRequestException)
        {
            return false;
        }
        catch (TaskCanceledException)
        {
            return false;
        }
        catch (JsonException)
        {
            return false;
        }
    }

    private async Task<List<string>?> GetOllamaModelsAsync()
    {
        try
        {
            using var response = await _http.GetAsync("http://127.0.0.1:11434/api/tags");
            if (!response.IsSuccessStatusCode)
            {
                return null;
            }

            await using var stream = await response.Content.ReadAsStreamAsync();
            using var document = await JsonDocument.ParseAsync(stream);
            return document.RootElement.GetProperty("models")
                .EnumerateArray()
                .Select(model => model.GetProperty("name").GetString())
                .Where(name => !string.IsNullOrWhiteSpace(name))
                .Cast<string>()
                .ToList();
        }
        catch (HttpRequestException)
        {
            return null;
        }
        catch (TaskCanceledException)
        {
            return null;
        }
        catch (JsonException)
        {
            return null;
        }
    }

    private async Task WaitUntilAsync(Func<Task<bool>> condition, TimeSpan timeout, string description)
    {
        var timer = Stopwatch.StartNew();
        while (timer.Elapsed < timeout)
        {
            if (await condition())
            {
                return;
            }

            await Task.Delay(TimeSpan.FromSeconds(2));
        }

        throw new TimeoutException("Не удалось дождаться " + description + " за " + timeout.TotalSeconds + " секунд.");
    }

    private async Task<(int ExitCode, string Output)> RunCommandAsync(
        string executable,
        string arguments,
        string workingDirectory,
        bool showOutput = true,
        TimeSpan? timeout = null)
    {
        using var process = new Process
        {
            StartInfo = new ProcessStartInfo(executable, arguments)
            {
                WorkingDirectory = workingDirectory,
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true
            }
        };
        var output = new List<string>();
        process.OutputDataReceived += (_, eventArgs) => CaptureOutput(eventArgs.Data, output, showOutput);
        process.ErrorDataReceived += (_, eventArgs) => CaptureOutput(eventArgs.Data, output, showOutput);
        process.Start();
        process.BeginOutputReadLine();
        process.BeginErrorReadLine();

        using var cancellation = new CancellationTokenSource(timeout ?? TimeSpan.FromMinutes(30));
        try
        {
            await process.WaitForExitAsync(cancellation.Token);
        }
        catch (OperationCanceledException)
        {
            process.Kill(true);
            throw new TimeoutException("Превышено время ожидания команды " + Path.GetFileName(executable) + ".");
        }

        return (process.ExitCode, string.Join(Environment.NewLine, output));
    }

    private void CaptureOutput(string? line, ICollection<string> output, bool showOutput)
    {
        if (line is null)
        {
            return;
        }

        lock (output)
        {
            output.Add(line);
        }

        if (showOutput && !string.IsNullOrWhiteSpace(line))
        {
            Log(line);
        }
    }

    private static Dictionary<string, string> ReadEnv(string path)
    {
        var values = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (var line in File.ReadLines(path))
        {
            var match = Regex.Match(line, @"^\s*(?:export\s+)?([^#=]+?)\s*=\s*(.*)$");
            if (!match.Success)
            {
                continue;
            }

            var key = match.Groups[1].Value.Trim();
            var value = match.Groups[2].Value.Trim();
            if (value.Length >= 2 && ((value[0] == '"' && value[^1] == '"') || (value[0] == '\'' && value[^1] == '\'')))
            {
                value = value[1..^1];
            }
            else
            {
                var comment = value.IndexOf(" #", StringComparison.Ordinal);
                if (comment >= 0)
                {
                    value = value[..comment].TrimEnd();
                }
            }

            values[key] = value;
        }

        return values;
    }

    private static void WriteFirstRunConfig(string path, string email, string password)
    {
        var contents = string.Join(Environment.NewLine, new[]
        {
            "DB_PASSWORD=" + NewSecret(),
            "JWT_SECRET=" + NewSecret() + NewSecret(),
            "ADMIN_EMAIL=" + QuoteEnvValue(email),
            "ADMIN_PASSWORD=" + QuoteEnvValue(password),
            "COMPOSE_PROJECT_NAME=versadoc-desktop",
            "HTTP_PORT=8085",
            "PUBLIC_URL=http://localhost:8085",
            "LLM_URL=http://host.docker.internal:11434/v1",
            "LLM_API_KEY=",
            "EMBEDDING_MODEL=qwen3-embedding:0.6b",
            "CHAT_MODEL=gemma4:e4b",
            "RAG_MIN_SCORE=0.15"
        }) + Environment.NewLine;
        File.WriteAllText(path, contents, new UTF8Encoding(false));
    }

    private static string NewSecret() => Convert.ToHexString(RandomNumberGenerator.GetBytes(32));

    private static string QuoteEnvValue(string value) =>
        "'" + value.Replace("\\", "\\\\", StringComparison.Ordinal).Replace("'", "\\'", StringComparison.Ordinal) + "'";

    private static bool UsesLocalOllama(string url) =>
        Regex.IsMatch(url, @"(?i)(localhost|127\.0\.0\.1|host\.docker\.internal):11434(?:/|$)");

    private static string? FindExecutable(string name)
    {
        foreach (var directory in (Environment.GetEnvironmentVariable("PATH") ?? "").Split(Path.PathSeparator, StringSplitOptions.RemoveEmptyEntries))
        {
            var path = Path.Combine(directory.Trim('"'), name);
            if (File.Exists(path))
            {
                return path;
            }
        }

        return null;
    }

    private static string? FindKnownDockerPath() =>
        FindExisting(
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Docker", "Docker", "resources", "bin", "docker.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "DockerDesktop", "resources", "bin", "docker.exe"));

    private static string? FindDockerDesktop() =>
        FindExisting(
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Docker", "Docker", "Docker Desktop.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "DockerDesktop", "Docker Desktop.exe"));

    private static string? FindKnownOllamaPath() =>
        FindExisting(
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "Ollama", "ollama.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Ollama", "ollama.exe"));

    private static string? FindExisting(params string[] candidates) => candidates.FirstOrDefault(File.Exists);

    private static bool IsDockerDesktopRunning()
    {
        var processes = Process.GetProcessesByName("Docker Desktop");
        try
        {
            return processes.Length > 0;
        }
        finally
        {
            foreach (var process in processes)
            {
                process.Dispose();
            }
        }
    }

    private static string QuoteArgument(string value) => "\"" + value.Replace("\"", "\\\"", StringComparison.Ordinal) + "\"";

    private void SetStatus(string text)
    {
        if (InvokeRequired)
        {
            BeginInvoke(new Action(() => SetStatus(text)));
            return;
        }

        _status.Text = text;
    }

    private void Log(string text)
    {
        if (InvokeRequired)
        {
            BeginInvoke(new Action(() => Log(text)));
            return;
        }

        _log.AppendText($"[{DateTime.Now:HH:mm:ss}] {text}{Environment.NewLine}");
    }
}

internal sealed class FirstRunForm : Form
{
    private readonly TextBox _email = new() { Text = "admin@example.org" };
    private readonly TextBox _password = new() { UseSystemPasswordChar = true };
    private readonly TextBox _confirmation = new() { UseSystemPasswordChar = true };

    public string Email => _email.Text.Trim();
    public string Password => _password.Text;

    public FirstRunForm()
    {
        Text = "Первичная настройка VersaDoc";
        Width = 520;
        Height = 310;
        MinimumSize = new Size(520, 310);
        MaximumSize = new Size(520, 310);
        StartPosition = FormStartPosition.CenterParent;
        FormBorderStyle = FormBorderStyle.FixedDialog;
        MaximizeBox = false;
        MinimizeBox = false;
        Font = new Font("Segoe UI", 9);

        var layout = new TableLayoutPanel
        {
            Dock = DockStyle.Fill,
            Padding = new Padding(18),
            ColumnCount = 2,
            RowCount = 5
        };
        layout.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 190));
        layout.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        layout.RowStyles.Add(new RowStyle(SizeType.Absolute, 42));
        layout.RowStyles.Add(new RowStyle(SizeType.Absolute, 42));
        layout.RowStyles.Add(new RowStyle(SizeType.Absolute, 42));
        layout.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
        layout.RowStyles.Add(new RowStyle(SizeType.Absolute, 42));

        layout.Controls.Add(new Label { Text = "Электронная почта:", AutoSize = true, Anchor = AnchorStyles.Left }, 0, 0);
        layout.Controls.Add(_email, 1, 0);
        layout.Controls.Add(new Label { Text = "Пароль (от 12 символов):", AutoSize = true, Anchor = AnchorStyles.Left }, 0, 1);
        layout.Controls.Add(_password, 1, 1);
        layout.Controls.Add(new Label { Text = "Повторите пароль:", AutoSize = true, Anchor = AnchorStyles.Left }, 0, 2);
        layout.Controls.Add(_confirmation, 1, 2);
        layout.Controls.Add(new Label
        {
            Text = "Локальные секреты базы и доступа создаются автоматически и хранятся в .env в папке установки.",
            AutoSize = true,
            MaximumSize = new Size(440, 0)
        }, 0, 3);
        layout.SetColumnSpan(layout.GetControlFromPosition(0, 3)!, 2);

        var buttons = new FlowLayoutPanel
        {
            Dock = DockStyle.Fill,
            FlowDirection = FlowDirection.RightToLeft
        };
        var save = new Button { Text = "Сохранить и запустить", AutoSize = true };
        var cancel = new Button { Text = "Отмена", AutoSize = true, DialogResult = DialogResult.Cancel };
        save.Click += (_, _) => SaveConfiguration();
        buttons.Controls.Add(save);
        buttons.Controls.Add(cancel);
        layout.Controls.Add(buttons, 0, 4);
        layout.SetColumnSpan(buttons, 2);

        AcceptButton = save;
        CancelButton = cancel;
        Controls.Add(layout);
    }

    private void SaveConfiguration()
    {
        try
        {
            _ = new MailAddress(Email);
        }
        catch (FormatException)
        {
            MessageBox.Show(this, "Введите корректный адрес электронной почты.", Text, MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return;
        }

        if (Password.Length < 12 || Password.Any(char.IsControl))
        {
            MessageBox.Show(this, "Пароль должен содержать не менее 12 символов без символов переноса строк.", Text, MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return;
        }

        if (Password != _confirmation.Text)
        {
            MessageBox.Show(this, "Пароли не совпадают.", Text, MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return;
        }

        DialogResult = DialogResult.OK;
        Close();
    }
}
